//! The QR code that signs the owner's phone in to a relay. It holds the relay's password, so only its
//! picture leaves this file: the window never gets the password as text, and nothing is stored or sent.
//! android/core/.../PhoneCode.kt reads it.
use super::*;
use qrcodegen::{QrCode, QrCodeEcc};

/// Not a link: a phone's own camera app then has nothing to open.
pub(super) const MARK: &str = "century-relay:";

pub(super) fn code(url: &str, name: &str, password: &str) -> Result<Value> {
    let text = format!("{MARK}{}", json!({"v":1,"url":url,"name":name,"password":password}));
    let qr = QrCode::encode_text(&text, QrCodeEcc::Medium).map_err(|_| "This relay's password is too long for a QR code.")?;
    let mut path = String::new();
    for y in 0..qr.size() {
        let mut x = 0;
        while x < qr.size() {
            let from = x;
            while x < qr.size() && qr.get_module(x, y) {
                x += 1;
            }
            if x > from {
                path += &format!("M{from} {y}h{}v1h-{}z", x - from, x - from);
            }
            x += 1;
        }
    }
    Ok(json!({"size":qr.size(),"path":path}))
}
