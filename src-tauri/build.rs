fn main() {
    println!("cargo:rerun-if-changed=../ui");
    println!("cargo:rerun-if-changed=icons/icon.ico");
    tauri_build::build()
}
