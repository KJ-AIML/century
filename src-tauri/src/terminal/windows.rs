use super::{Dimensions, Output, Program};
use std::ffi::{OsStr, OsString};
use std::fs::File;
use std::io::{self, Read};
use std::mem::{size_of, size_of_val};
use std::os::windows::ffi::{OsStrExt, OsStringExt};
use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle};
use std::path::{Path, PathBuf};
use std::ptr;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{sync_channel, SyncSender};
use std::sync::{Arc, Mutex};
use std::thread::{Builder, JoinHandle};
use std::time::Instant;
use windows_sys::Win32::Foundation::HANDLE;
use windows_sys::Win32::System::Console::{
    ClosePseudoConsole, CreatePseudoConsole, ResizePseudoConsole, COORD, HPCON,
};
use windows_sys::Win32::System::JobObjects::{
    CreateJobObjectW, JobObjectExtendedLimitInformation, SetInformationJobObject,
    JOBOBJECT_EXTENDED_LIMIT_INFORMATION, JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
};
use windows_sys::Win32::System::Pipes::CreatePipe;
use windows_sys::Win32::System::SystemInformation::GetSystemDirectoryW;
use windows_sys::Win32::System::Threading::{
    CreateProcessW, DeleteProcThreadAttributeList, GetExitCodeProcess, InitializeProcThreadAttributeList,
    UpdateProcThreadAttribute, WaitForSingleObject, CREATE_UNICODE_ENVIRONMENT,
    EXTENDED_STARTUPINFO_PRESENT, INFINITE, LPPROC_THREAD_ATTRIBUTE_LIST, PROCESS_INFORMATION,
    PROC_THREAD_ATTRIBUTE_JOB_LIST, PROC_THREAD_ATTRIBUTE_PSEUDOCONSOLE, STARTF_USESTDHANDLES,
    STARTUPINFOEXW,
};
mod input;

struct PseudoConsole(HPCON);

impl Drop for PseudoConsole {
    fn drop(&mut self) {
        // HPCON needs its own close function. The output reader keeps draining during the call.
        unsafe { ClosePseudoConsole(self.0) }
    }
}

struct AttributeList(Vec<usize>);

impl AttributeList {
    fn new() -> io::Result<Self> {
        let mut size = 0;
        unsafe { InitializeProcThreadAttributeList(ptr::null_mut(), 2, 0, &mut size) };
        if size == 0 {
            return Err(io::Error::last_os_error());
        }
        // The opaque Windows structure requires pointer alignment.
        let mut storage = vec![0; size.div_ceil(size_of::<usize>())];
        let list = storage.as_mut_ptr().cast();
        if unsafe { InitializeProcThreadAttributeList(list, 2, 0, &mut size) } == 0 {
            return Err(io::Error::last_os_error());
        }
        Ok(Self(storage))
    }

    fn raw(&mut self) -> LPPROC_THREAD_ATTRIBUTE_LIST {
        self.0.as_mut_ptr().cast()
    }
}

impl Drop for AttributeList {
    fn drop(&mut self) {
        unsafe { DeleteProcThreadAttributeList(self.raw()) }
    }
}

fn pipe() -> io::Result<(OwnedHandle, OwnedHandle)> {
    let mut read = ptr::null_mut();
    let mut write = ptr::null_mut();
    // Default security attributes make both new handles non-inheritable.
    unsafe {
        if CreatePipe(&mut read, &mut write, ptr::null(), 0) == 0 {
            return Err(io::Error::last_os_error());
        }
        Ok((
            OwnedHandle::from_raw_handle(read),
            OwnedHandle::from_raw_handle(write),
        ))
    }
}

fn process_job() -> io::Result<OwnedHandle> {
    unsafe {
        let handle = CreateJobObjectW(ptr::null(), ptr::null());
        if handle.is_null() {
            return Err(io::Error::last_os_error());
        }
        let job = OwnedHandle::from_raw_handle(handle);
        let mut limits = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
        limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
        if SetInformationJobObject(
            handle,
            JobObjectExtendedLimitInformation,
            (&raw const limits).cast(),
            size_of_val(&limits) as u32,
        ) == 0
        {
            return Err(io::Error::last_os_error());
        }
        Ok(job)
    }
}

fn powershell() -> io::Result<PathBuf> {
    let mut directory = vec![0u16; 32768];
    let len =
        unsafe { GetSystemDirectoryW(directory.as_mut_ptr(), directory.len() as u32) } as usize;
    if len == 0 {
        return Err(io::Error::last_os_error());
    }
    if len >= directory.len() {
        return Err(io::Error::other(
            "The Windows system directory is too long.",
        ));
    }
    let dir = PathBuf::from(OsString::from_wide(&directory[..len]));
    Ok(dir.join(r"WindowsPowerShell\v1.0\powershell.exe"))
}

fn wide(value: &OsStr) -> io::Result<Vec<u16>> {
    let mut result: Vec<_> = value.encode_wide().collect();
    if result.contains(&0) {
        return Err(io::Error::other(
            "A terminal path contains a null character.",
        ));
    }
    result.push(0);
    Ok(result)
}

fn spawn_shell(
    cwd: &Path,
    db: &Path,
    program: &Program,
    console: HPCON,
    job: &OwnedHandle,
) -> io::Result<OwnedHandle> {
    let (app, mut command, environment) = match program {
        Program::Shell { task } => {
            // These encodings belong to this pseudoconsole. Legacy Console.ReadLine
            // would otherwise transcode a Unicode input line through the OEM code page.
            let command = wide(OsStr::new(
                r#"powershell.exe -NoLogo -NoProfile -NoExit -Command "[Console]::InputEncoding = [Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)""#,
            ))?;
            let environment = crate::native_console::board_environment(
                db,
                &[
                    ("CENTURY_TASK_ID", Some(task.as_str())),
                    ("CENTURY_SESSION_ID", None),
                    ("CENTURY_RUN_ID", None),
                ],
            )
            .map_err(io::Error::other)?;
            (wide(powershell()?.as_os_str())?, command, environment)
        }
        // PowerShell takes the command as UTF-16 in base64, so nothing in it is read as an argument.
        // Whether the last command worked decides: `$LASTEXITCODE` may be an
        // earlier program's (a cmdlet that fails after a failed program reports that program's code).
        Program::Run { command } => {
            use base64::Engine;
            let script = format!(
                "[Console]::InputEncoding = [Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)\n{command}\n$centuryOk = $?; if ($centuryOk) {{ exit 0 }}; if ($LASTEXITCODE) {{ exit $LASTEXITCODE }}; exit 1"
            );
            let bytes: Vec<u8> = script.encode_utf16().flat_map(u16::to_le_bytes).collect();
            let encoded = base64::engine::general_purpose::STANDARD.encode(bytes);
            let line = wide(OsStr::new(&format!("powershell.exe -NoLogo -NoProfile -EncodedCommand {encoded}")))?;
            let environment = crate::native_console::board_environment(
                db,
                &[("CENTURY_TASK_ID", None), ("CENTURY_SESSION_ID", None), ("CENTURY_RUN_ID", None)],
            )
            .map_err(io::Error::other)?;
            (wide(powershell()?.as_os_str())?, line, environment)
        }
        // An agent CLI runs as the session it belongs to, so its board posts carry its identity.
        Program::Agent { app, args, session, run, env } => {
            let mut identity: Vec<(&str, Option<&str>)> = vec![
                ("CENTURY_TASK_ID", None),
                ("CENTURY_SESSION_ID", Some(session.as_str())),
                ("CENTURY_RUN_ID", Some(run.as_str())),
            ];
            identity.extend(env.iter().map(|(k, v)| (k.as_str(), Some(v.as_str()))));
            let environment = crate::native_console::board_environment(db, &identity)
                .map_err(io::Error::other)?;
            (app.clone(), args.clone(), environment)
        }
    };
    let cwd = wide(cwd.as_os_str())?;
    let jobs = [job.as_raw_handle()];
    let mut list = AttributeList::new()?;
    // Windows takes the HPCON value directly and a pointer to the array of jobs. Both live
    // through attribute-list destruction. Job assignment at creation also covers an immediate exit.
    unsafe {
        if UpdateProcThreadAttribute(
            list.raw(),
            0,
            PROC_THREAD_ATTRIBUTE_PSEUDOCONSOLE as usize,
            console as *const _,
            size_of::<HPCON>(),
            ptr::null_mut(),
            ptr::null(),
        ) == 0
            || UpdateProcThreadAttribute(
                list.raw(),
                0,
                PROC_THREAD_ATTRIBUTE_JOB_LIST as usize,
                jobs.as_ptr().cast(),
                size_of::<HANDLE>(),
                ptr::null_mut(),
                ptr::null(),
            ) == 0
        {
            return Err(io::Error::last_os_error());
        }
        let mut startup = STARTUPINFOEXW::default();
        startup.StartupInfo.cb = size_of::<STARTUPINFOEXW>() as u32;
        // Null explicit standard handles make Windows populate them from the pseudoconsole
        // even when Century's own stdout/stderr happen to be redirected to a pipe or file.
        startup.StartupInfo.dwFlags = STARTF_USESTDHANDLES;
        startup.lpAttributeList = list.raw();
        let mut info = PROCESS_INFORMATION::default();
        if CreateProcessW(
            app.as_ptr(),
            command.as_mut_ptr(),
            ptr::null(),
            ptr::null(),
            0,
            EXTENDED_STARTUPINFO_PRESENT | CREATE_UNICODE_ENVIRONMENT,
            environment.as_ptr().cast(),
            cwd.as_ptr(),
            &startup.StartupInfo,
            &mut info,
        ) == 0
        {
            return Err(io::Error::last_os_error());
        }
        drop(OwnedHandle::from_raw_handle(info.hThread));
        Ok(OwnedHandle::from_raw_handle(info.hProcess))
    }
}

impl From<Dimensions> for COORD {
    fn from(size: Dimensions) -> Self {
        Self {
            X: size.cols,
            Y: size.rows,
        }
    }
}

fn check_hresult(status: i32) -> io::Result<()> {
    if status >= 0 {
        return Ok(());
    }
    let code = status as u32;
    if code >> 16 == 0x8007 {
        return Err(io::Error::from_raw_os_error((code & 0xffff) as i32));
    }
    Err(io::Error::other(format!(
        "Windows ConPTY returned 0x{code:08X}."
    )))
}

struct Live {
    input: SyncSender<Vec<u8>>,
    job: OwnedHandle,
    console: PseudoConsole,
}

struct Control(Mutex<Option<Live>>);

impl Control {
    fn stop(&self) {
        let live = self.0.lock().unwrap().take();
        if let Some(Live {
            input,
            job,
            console,
        }) = live
        {
            drop(input);
            drop(job); // KILL_ON_JOB_CLOSE covers the shell and every subprocess in its job.
            drop(console);
        }
    }
}

pub(super) struct Shell {
    control: Arc<Control>,
    threads: Mutex<Vec<JoinHandle<()>>>,
}

impl Shell {
    pub(super) fn start(
        cwd: &Path,
        db: &Path,
        program: &Program,
        size: Dimensions,
        output: Arc<Mutex<Output>>,
    ) -> Result<Self, String> {
        Self::spawn(cwd, db, program, size, output)
            .map_err(|e| format!("Could not open the terminal: {e}"))
    }

    fn spawn(
        cwd: &Path,
        db: &Path,
        program: &Program,
        size: Dimensions,
        output: Arc<Mutex<Output>>,
    ) -> io::Result<Self> {
        let (input_read, input_write) = pipe()?;
        let (output_read, output_write) = pipe()?;
        let win32_input = Arc::new(AtomicBool::new(false));
        let read_mode = win32_input.clone();
        let exit_output = output.clone();
        let reader = Builder::new()
            .name("century-pty-output".into())
            .spawn(move || {
                let mut pipe = File::from(output_read);
                let mut chunk = [0; 16384];
                let mut mode = input::ModeReader::default();
                loop {
                    match pipe.read(&mut chunk) {
                        Ok(0) => break,
                        Ok(n) => {
                            mode.observe(&chunk[..n], &read_mode);
                            let _ = output.lock().unwrap().append(&chunk[..n]);
                        }
                        Err(e) if e.kind() == io::ErrorKind::Interrupted => continue,
                        Err(_) => break,
                    }
                }
                let mut out = output.lock().unwrap();
                out.ended_at = Some(Instant::now());
                out.eof = true;
            })?;
        let mut raw = 0;
        check_hresult(unsafe {
            CreatePseudoConsole(
                size.into(),
                input_read.as_raw_handle(),
                output_write.as_raw_handle(),
                0,
                &mut raw,
            )
        })?;
        let console = PseudoConsole(raw);
        let job = process_job()?;
        let process = spawn_shell(cwd, db, program, console.0, &job)?;
        // The host's extra copies would prevent broken-pipe/EOF when ConPTY exits.
        drop(input_read);
        drop(output_write);

        let (input, queued) = sync_channel::<Vec<u8>>(32);
        let writer = Builder::new()
            .name("century-pty-input".into())
            .spawn(move || {
                let mut pipe = File::from(input_write);
                let mut keyboard = input::Keyboard::default();
                for bytes in queued {
                    if keyboard
                        .write(&mut pipe, &bytes, win32_input.load(Ordering::Relaxed))
                        .is_err()
                    {
                        break;
                    }
                }
            })?;
        let control = Arc::new(Control(Mutex::new(Some(Live {
            input,
            job,
            console,
        }))));
        let watch_control = control.clone();
        let watcher = Builder::new()
            .name("century-pty-exit".into())
            .spawn(move || {
                unsafe { WaitForSingleObject(process.as_raw_handle(), INFINITE) };
                let mut code = 0u32;
                if unsafe { GetExitCodeProcess(process.as_raw_handle(), &mut code) } != 0 {
                    exit_output.lock().unwrap().exit = Some(code as i32);
                }
                // A normal shell exit also closes attached descendants and lets the reader drain.
                watch_control.stop();
            })?;
        Ok(Self {
            control,
            threads: Mutex::new(vec![watcher, writer, reader]),
        })
    }

    pub(super) fn write(&self, bytes: &[u8]) -> Result<(), String> {
        let input = {
            let live = self.control.0.lock().unwrap();
            live.as_ref()
                .ok_or("This terminal has exited.")?
                .input
                .clone()
        };
        // A paste can outpace the pipe. Wait for space without holding up resize or close.
        // Closing the job and ConPTY breaks a blocked pipe write and drops its receiver.
        input
            .send(bytes.to_vec())
            .map_err(|_| "This terminal has exited.".into())
    }

    pub(super) fn resize(&self, size: Dimensions) -> Result<(), String> {
        let live = self.control.0.lock().unwrap();
        let console = &live.as_ref().ok_or("This terminal has exited.")?.console;
        check_hresult(unsafe { ResizePseudoConsole(console.0, size.into()) })
            .map_err(|e| format!("Could not resize the terminal: {e}"))
    }

    pub(super) fn close(&self) {
        self.control.stop();
        let threads = std::mem::take(&mut *self.threads.lock().unwrap());
        for worker in threads {
            let _ = worker.join();
        }
    }
}

impl Drop for Shell {
    fn drop(&mut self) {
        self.close();
    }
}

#[cfg(test)]
mod tests;
