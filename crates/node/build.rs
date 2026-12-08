//! Build script: napi-rs setup, and on Windows a version resource (VERSIONINFO)
//! so the `.node` file carries its product name and version. Code signing
//! (SignPath) requires both and checks them on every release (decision 0020).

// `cargo:` lines on stdout are how a build script talks to Cargo.
#![allow(clippy::print_stdout)]

use std::env;
use std::error::Error;
use std::fs;
use std::path::PathBuf;

/// Must match the npm package and project name (SignPath: "the product name must
/// match the project name").
const PRODUCT_NAME: &str = "native-biometrics";

fn main() -> Result<(), Box<dyn Error>> {
    napi_build::setup();
    if env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("windows") {
        embed_version_resource()?;
    }
    Ok(())
}

fn embed_version_resource() -> Result<(), Box<dyn Error>> {
    // The workspace version; scripts/check/check-versions.mjs keeps it equal to the
    // npm package version, so the binary and the package always agree.
    let version = env::var("CARGO_PKG_VERSION")?;
    let path = PathBuf::from(env::var("OUT_DIR")?).join("version.rc");
    fs::write(&path, version_rc(&version))?;
    let result = embed_resource::compile_for_cdylib(&path, embed_resource::NONE);
    if cfg!(windows) {
        // A Windows host builds every binary we ship: a missing resource is an error.
        result.manifest_required()?;
    } else if let Err(e) = result.manifest_optional() {
        // Cross-checks from Linux (`cargo check --target *-pc-windows-msvc` in CI)
        // never link, so they do not need the resource.
        println!("cargo:warning=version resource not built on this host: {e}");
    }
    Ok(())
}

/// `1.2.3-beta.4+build` → `1,2,3,0` (VERSIONINFO needs four 16-bit numbers).
fn numeric_version(version: &str) -> String {
    let core = version.split(['-', '+']).next().unwrap_or_default();
    let mut parts = core.split('.').map(|p| p.parse::<u16>().unwrap_or(0));
    let mut next = || parts.next().unwrap_or(0);
    format!("{},{},{},0", next(), next(), next())
}

/// The resource script. No `#include`: rc.exe then needs no SDK include path,
/// so the numeric flags are spelled out (`VOS_NT_WINDOWS32`, `VFT_DLL`).
fn version_rc(version: &str) -> String {
    let numeric = numeric_version(version);
    format!(
        r#"1 VERSIONINFO
FILEVERSION {numeric}
PRODUCTVERSION {numeric}
FILEFLAGSMASK 0x3fL
FILEFLAGS 0x0L
FILEOS 0x40004L
FILETYPE 0x2L
FILESUBTYPE 0x0L
BEGIN
  BLOCK "StringFileInfo"
  BEGIN
    BLOCK "040904b0"
    BEGIN
      VALUE "CompanyName", "native-biometrics contributors"
      VALUE "FileDescription", "native-biometrics: Windows Hello for Node.js and Electron"
      VALUE "FileVersion", "{version}"
      VALUE "InternalName", "{PRODUCT_NAME}"
      VALUE "LegalCopyright", "MIT License, native-biometrics contributors"
      VALUE "OriginalFilename", "{PRODUCT_NAME}.node"
      VALUE "ProductName", "{PRODUCT_NAME}"
      VALUE "ProductVersion", "{version}"
    END
  END
  BLOCK "VarFileInfo"
  BEGIN
    VALUE "Translation", 0x409, 1200
  END
END
"#
    )
}
