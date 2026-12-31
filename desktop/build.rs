use image::codecs::ico::{IcoEncoder, IcoFrame};
use image::imageops::{FilterType, overlay};
use image::{ExtendedColorType, RgbaImage};
use std::{env, fs, path::PathBuf};

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let source = "../dashboard/public/logo-openshorts.png";
    println!("cargo:rerun-if-changed={source}");
    let logo = image::open(source)?;
    let out = PathBuf::from(env::var_os("OUT_DIR").unwrap());
    let icon = out.join("OpenShorts.ico");
    let mut frames = Vec::new();
    for size in [16, 20, 24, 32, 40, 48, 64, 96, 128, 256] {
        let scaled = logo.resize(size, size, FilterType::Lanczos3).into_rgba8();
        let mut square = RgbaImage::new(size, size);
        let x = (size - scaled.width()) / 2;
        let y = (size - scaled.height()) / 2;
        overlay(&mut square, &scaled, x.into(), y.into());
        frames.push(IcoFrame::as_png(
            &square,
            size,
            size,
            ExtendedColorType::Rgba8,
        )?);
    }
    IcoEncoder::new(fs::File::create(&icon)?).encode_images(&frames)?;

    // GPUI loads icon resource 1 for its Windows window class.
    let rc = out.join("OpenShorts.rc");
    fs::write(
        &rc,
        format!("1 ICON \"{}\"\n", icon.to_string_lossy().replace('\\', "/")),
    )?;
    embed_resource::compile(rc, embed_resource::NONE)
        .manifest_required()
        .expect("failed to embed the OpenShorts icon");
    Ok(())
}
