fn main() {
    // BRUMA_CHECK_WINDOWS=1 cargo check --target x86_64-pc-windows-msvc
    // checks the Windows code from a Mac without Microsoft's tools
    // (only needed to embed the icon in the final .exe).
    println!("cargo:rerun-if-env-changed=BRUMA_CHECK_WINDOWS");
    if std::env::var("BRUMA_CHECK_WINDOWS").is_ok() {
        println!("cargo:rustc-check-cfg=cfg(desktop)");
        println!("cargo:rustc-cfg=desktop");
        println!("cargo:rustc-env=TAURI_ENV_TARGET_TRIPLE={}", std::env::var("TARGET").unwrap());
        return;
    }
    tauri_build::build()
}
