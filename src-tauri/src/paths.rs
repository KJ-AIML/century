use std::path::PathBuf;

pub fn database_path() -> Result<PathBuf, String> {
    let configured =
        std::env::var_os("CENTURY_BOARD_DB").or_else(|| std::env::var_os("CENTURY_DB"));
    if let Some(value) = configured {
        let path = PathBuf::from(value);
        return path
            .is_absolute()
            .then_some(path)
            .ok_or_else(|| "The Century database path must be absolute.".to_owned());
    }
    #[cfg(windows)]
    {
        let base = std::env::var_os("LOCALAPPDATA").ok_or_else(|| {
            "The Windows local application data folder is unavailable.".to_owned()
        })?;
        return Ok(PathBuf::from(base).join("Century").join("century.sqlite3"));
    }
    #[cfg(target_os = "macos")]
    {
        let home = std::env::var_os("HOME")
            .filter(|v| !v.is_empty())
            .ok_or_else(|| "The macOS home directory is unavailable.".to_owned())?;
        return Ok(PathBuf::from(home)
            .join("Library")
            .join("Application Support")
            .join("Century")
            .join("century.sqlite3"));
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        let base = std::env::var_os("XDG_DATA_HOME")
            .filter(|v| !v.is_empty())
            .map(PathBuf::from)
            .or_else(|| {
                std::env::var_os("HOME")
                    .filter(|v| !v.is_empty())
                    .map(|h| PathBuf::from(h).join(".local").join("share"))
            })
            .ok_or_else(|| "The local application data folder is unavailable.".to_owned())?;
        return Ok(base.join("century").join("century.sqlite3"));
    }
}
