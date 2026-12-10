#[cfg(windows)]
pub(crate) fn start() -> Result<(), String> {
    use windows_sys::Win32::UI::Input::KeyboardAndMouse::{
        GetAsyncKeyState, SendInput, INPUT, INPUT_KEYBOARD, KEYBDINPUT, KEYEVENTF_KEYUP,
        VK_CONTROL, VK_H, VK_LWIN, VK_MENU, VK_RWIN, VK_SHIFT,
    };
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        GetForegroundWindow, GetWindowThreadProcessId,
    };
    unsafe {
        let mut owner = 0;
        GetWindowThreadProcessId(GetForegroundWindow(), &mut owner);
        if owner != std::process::id() {
            return Err("Focus the Century message box first.".into());
        }
        if [VK_CONTROL, VK_SHIFT, VK_MENU, VK_LWIN, VK_RWIN]
            .iter()
            .any(|k| GetAsyncKeyState(i32::from(*k)) < 0)
        {
            return Err("Release the modifier keys before starting voice typing.".into());
        }
        let events = [
            (VK_LWIN, 0),
            (VK_H, 0),
            (VK_H, KEYEVENTF_KEYUP),
            (VK_LWIN, KEYEVENTF_KEYUP),
        ]
        .map(|(key, flags)| {
            let mut input = INPUT::default();
            input.r#type = INPUT_KEYBOARD;
            input.Anonymous.ki = KEYBDINPUT {
                wVk: key,
                dwFlags: flags,
                ..Default::default()
            };
            input
        });
        if SendInput(
            events.len() as u32,
            events.as_ptr(),
            std::mem::size_of::<INPUT>() as i32,
        ) != events.len() as u32
        {
            return Err(
                "Windows could not open voice typing. Focus the message box and press Win+H."
                    .into(),
            );
        }
    }
    Ok(())
}
#[cfg(target_os = "macos")]
pub(crate) fn start() -> Result<(), String> {
    Err(
        "Use macOS Dictation (press Fn twice or your Dictation shortcut) in the message box."
            .into(),
    )
}

#[cfg(not(any(windows, target_os = "macos")))]
pub(crate) fn start() -> Result<(), String> {
    Err("Use your system’s dictation shortcut in the message box.".into())
}
