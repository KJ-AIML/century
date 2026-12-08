param(
    [Parameter(Mandatory)][int]$CenturyProcessId,
    [Parameter(Mandatory)][ValidateSet('Save','Open')][string]$Mode,
    [Parameter(Mandatory)][string]$Invitation
)
$ErrorActionPreference = 'Stop'
trap {
    [Console]::Error.WriteLine('TEAM_PICKER_ERROR ' + $_.Exception.GetBaseException().Message)
    exit 1
}
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes

$target = Get-Process -Id $CenturyProcessId
if ($target.ProcessName -ne 'Century') { throw 'Expected the test Century process.' }
$fullPath = [IO.Path]::GetFullPath($Invitation)
if ($fullPath -notmatch '[\\/]src-tauri[\\/]target[\\/]team-dogfood-[^\\/]+[\\/]member-invitation\.json$') {
    throw 'The selection must stay in the isolated dogfood fixture.'
}
$exists = [IO.File]::Exists($fullPath)
if (($Mode -eq 'Save' -and $exists) -or ($Mode -eq 'Open' -and -not $exists)) {
    throw 'Unexpected invitation file state before opening the picker.'
}

$element = [System.Windows.Automation.AutomationElement]
$kind = [System.Windows.Automation.ControlType]
$scope = [System.Windows.Automation.TreeScope]
function Condition($property, $value) {
    return [System.Windows.Automation.PropertyCondition]::new($property, $value)
}
$title = if ($Mode -eq 'Save') {'Save one session invitation'} else {'Join the team with this local session'}
$windowMatch = [System.Windows.Automation.AndCondition]::new(
    (Condition $element::ProcessIdProperty $CenturyProcessId),
    (Condition $element::NameProperty $title),
    (Condition $element::ControlTypeProperty $kind::Window))
$deadline = [DateTime]::UtcNow.AddSeconds(25)
$dialog = $null
while ($null -eq $dialog -and [DateTime]::UtcNow -lt $deadline) {
    if ($target.HasExited) { throw 'Century exited before showing its native picker.' }
    $dialog = $element::RootElement.FindFirst($scope::Children, $windowMatch)
    if ($null -eq $dialog) { Start-Sleep -Milliseconds 120 }
}
if ($null -eq $dialog) { throw "Could not find '$title' owned by test PID $CenturyProcessId." }

# Some Explorer builds expose the file list to UIA but omit native edit/button
# children from that tree. Resolve those two standard controls by their Win32
# control IDs, starting at the HWND of the matched UIA window. Never use focus
# or keyboard input to select the destination for a message.
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Text;
using System.Collections.Generic;
public static class CenturyPicker {
    private delegate bool Visitor(IntPtr h, IntPtr state);
    [DllImport("user32.dll")] private static extern bool EnumChildWindows(IntPtr parent, Visitor f, IntPtr state);
    [DllImport("user32.dll")] private static extern int GetDlgCtrlID(IntPtr h);
    [DllImport("user32.dll")] private static extern IntPtr GetParent(IntPtr h);
    [DllImport("user32.dll")] private static extern IntPtr GetLastActivePopup(IntPtr h);
    [DllImport("user32.dll")] private static extern bool IsWindow(IntPtr h);
    [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
    [DllImport("user32.dll",CharSet=CharSet.Unicode)] private static extern int GetClassName(IntPtr h, StringBuilder b, int n);
    [DllImport("user32.dll",CharSet=CharSet.Unicode,EntryPoint="SendMessageTimeoutW")] private static extern IntPtr SetText(IntPtr h,uint m,IntPtr w,string value,uint flags,uint timeout,out IntPtr result);
    [DllImport("user32.dll",CharSet=CharSet.Unicode,EntryPoint="SendMessageTimeoutW")] private static extern IntPtr ReadText(IntPtr h,uint m,IntPtr w,StringBuilder value,uint flags,uint timeout,out IntPtr result);
    [DllImport("user32.dll",EntryPoint="SendMessageTimeoutW")] private static extern IntPtr Message(IntPtr h,uint m,IntPtr w,IntPtr l,uint flags,uint timeout,out IntPtr result);
    [DllImport("user32.dll",EntryPoint="PostMessageW",SetLastError=true)] private static extern bool PostCommand(IntPtr h,uint m,IntPtr w,IntPtr l);
    public static bool Select(IntPtr root, uint process, string path, bool saving, out string diagnostic) {
        uint pid;
        GetWindowThreadProcessId(root,out pid);
        if(root==IntPtr.Zero || pid!=process)throw new InvalidOperationException("Dialog owner changed.");
        IntPtr edit=IntPtr.Zero, button=IntPtr.Zero, nativeEdit=IntPtr.Zero;
        int nameEdits=0;
        IntPtr suggestedEdit=IntPtr.Zero;
        var editHints=new List<string>();
        var ids=new List<string>();
        EnumChildWindows(root,delegate(IntPtr h,IntPtr state){
            uint childPid; GetWindowThreadProcessId(h,out childPid); if(childPid!=process)return true;
            var cls=new StringBuilder(128);GetClassName(h,cls,128);
            string name=cls.ToString();int id=GetDlgCtrlID(h);
            if(name=="Edit" || name=="Button" || name.StartsWith("ComboBox"))ids.Add(name+"#"+id);
            if(name=="Button" && id==1)button=h;
            if(name=="Edit"){
                IntPtr n;var old=new StringBuilder(512);
                ReadText(h,0x000D,new IntPtr(old.Capacity),old,2,3000,out n);
                var oldText=old.ToString();
                bool suggested=String.Equals(oldText,"century-team.json",StringComparison.OrdinalIgnoreCase)
                    || String.Equals(oldText,"century-team",StringComparison.OrdinalIgnoreCase);
                if(suggested)suggestedEdit=h;
                editHints.Add("Edit#"+id+" length="+oldText.Length+" suggested="+suggested);
                if(id==1001){nativeEdit=h;nameEdits++;}
                for(IntPtr p=h;p!=root && p!=IntPtr.Zero;p=GetParent(p)){
                    if(GetDlgCtrlID(p)==1148 || GetDlgCtrlID(p)==1152){edit=h;break;}
                }
            }
            return true;
        },IntPtr.Zero);
        diagnostic=String.Join(", ",ids.ToArray());
        if(edit==IntPtr.Zero && nameEdits==1)edit=nativeEdit;
        if(saving && suggestedEdit!=IntPtr.Zero)edit=suggestedEdit;
        if(edit==IntPtr.Zero || button==IntPtr.Zero)return false;
        IntPtr result;
        if(saving && suggestedEdit==IntPtr.Zero)
            throw new InvalidOperationException("Suggested file name could not be matched. "+String.Join(", ",editHints.ToArray()));
        // Replace the selected text like an edit operation so Shell receives
        // the change notification as well as the new contents of the control.
        if(Message(edit,0x00B1,IntPtr.Zero,new IntPtr(-1),2,3000,out result)==IntPtr.Zero ||
           SetText(edit,0x00C2,new IntPtr(1),path,2,3000,out result)==IntPtr.Zero)
            throw new InvalidOperationException("The file name could not be set on the verified dialog.");
        var actual=new StringBuilder(path.Length+2);
        if(ReadText(edit,0x000D,new IntPtr(actual.Capacity),actual,2,3000,out result)==IntPtr.Zero || actual.ToString()!=path)
            throw new InvalidOperationException("The verified edit did not retain the requested path.");
        if(!PostCommand(root,0x0111,new IntPtr(1),button))
            throw new InvalidOperationException("The verified dialog rejected its IDOK command.");
        var end=DateTime.UtcNow.AddSeconds(8);
        while(IsWindow(root) && DateTime.UtcNow<end) {
            IntPtr popup = GetLastActivePopup(root);
            uint popupPid;
            GetWindowThreadProcessId(popup,out popupPid);
            if(popup!=root && popup!=IntPtr.Zero && popupPid==process) {
                throw new InvalidOperationException("Windows requested additional confirmation for the unique test invitation.");
            }
            System.Threading.Thread.Sleep(120);
        }
        if(IsWindow(root)) throw new InvalidOperationException("Verified file picker remained open after IDOK.");
        return true;
    }
}
'@

# The standard file-name edit is inside cmb13 (1148); 1001 is its edit ID.
# Only search descendants of the already matched, process-owned dialog.
$editMatch = Condition $element::ControlTypeProperty $kind::Edit
$nameId = Condition $element::AutomationIdProperty '1001'
$buttonMatch = Condition $element::AutomationIdProperty '1'
$edit = $null
$submit = $null
$controlsDeadline = [DateTime]::UtcNow.AddSeconds(2)
while (($null -eq $edit -or $null -eq $submit) -and [DateTime]::UtcNow -lt $controlsDeadline) {
    $nameBox = $dialog.FindFirst($scope::Descendants, (Condition $element::AutomationIdProperty '1148'))
    if ($null -eq $nameBox) { $nameBox = $dialog.FindFirst($scope::Descendants, (Condition $element::AutomationIdProperty 'FileNameControlHost')) }
    if ($null -ne $nameBox) { $edit = $nameBox.FindFirst($scope::Descendants, $editMatch) }
    if ($null -eq $edit) {
        $edit = $dialog.FindFirst($scope::Descendants, [System.Windows.Automation.AndCondition]::new($editMatch, $nameId))
    }
    if ($null -eq $edit -and $null -ne $nameBox -and $nameBox.Current.ControlType -eq $kind::ComboBox) { $edit = $nameBox }
    $submit = $dialog.FindFirst($scope::Descendants, $buttonMatch)
    if ($null -eq $edit -or $null -eq $submit) { Start-Sleep -Milliseconds 120 }
}
if ($null -eq $edit -or $null -eq $submit) {
    $controls = ''
    if ([CenturyPicker]::Select([IntPtr]$dialog.Current.NativeWindowHandle,[uint32]$CenturyProcessId,$fullPath,($Mode -eq 'Save'),[ref]$controls)) { return }
    throw "The '$title' file-name field or confirmation button was unavailable. Native controls: $controls"
}
$valuePattern = $edit.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern)
$valuePattern.SetValue($fullPath)
if ($valuePattern.Current.Value -ne $fullPath) { throw 'The picker did not retain the intended fixture path.' }
$button = $submit.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern)
$button.Invoke()
