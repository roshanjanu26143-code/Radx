//! Asks Windows whether a program carries a valid publisher signature (the same check as "Digital Signatures" in Properties).

#[cfg(windows)]
pub fn check(program: &[u8]) -> Result<(), String> {
    use std::{os::windows::ffi::OsStrExt, ptr::null_mut};
    use windows_sys::Win32::Security::WinTrust::*;

    let folder = std::env::temp_dir().join(format!("radx-update-check-{}", std::process::id()));
    std::fs::create_dir_all(&folder).map_err(|e| e.to_string())?;
    let path = folder.join("installer.exe");
    std::fs::write(&path, program).map_err(|e| e.to_string())?;
    let wide: Vec<u16> = path.as_os_str().encode_wide().chain([0]).collect();

    // SAFETY: every structure is zeroed, sized and filled as WinVerifyTrust requires, and outlives both calls.
    let status = unsafe {
        let mut file: WINTRUST_FILE_INFO = std::mem::zeroed();
        file.cbStruct = std::mem::size_of::<WINTRUST_FILE_INFO>() as u32;
        file.pcwszFilePath = wide.as_ptr();
        let mut data: WINTRUST_DATA = std::mem::zeroed();
        data.cbStruct = std::mem::size_of::<WINTRUST_DATA>() as u32;
        data.dwUIChoice = WTD_UI_NONE;
        data.fdwRevocationChecks = WTD_REVOKE_WHOLECHAIN;
        data.dwUnionChoice = WTD_CHOICE_FILE;
        data.Anonymous.pFile = &mut file;
        data.dwStateAction = WTD_STATEACTION_VERIFY;
        let mut action = WINTRUST_ACTION_GENERIC_VERIFY_V2;
        let status = WinVerifyTrust(null_mut(), &mut action, &mut data as *mut _ as *mut _);
        data.dwStateAction = WTD_STATEACTION_CLOSE;
        WinVerifyTrust(null_mut(), &mut action, &mut data as *mut _ as *mut _);
        status
    };
    let _ = std::fs::remove_dir_all(&folder);
    if status == 0 { Ok(()) } else { Err(format!("Windows answered 0x{:08X}", status as u32)) }
}

#[cfg(not(windows))]
pub fn check(_: &[u8]) -> Result<(), String> {
    Err("only available on Windows".into())
}
