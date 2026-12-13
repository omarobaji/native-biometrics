//! From a Windows Hello signature to a 32-byte key, with Windows CNG.
//!
//! The signature is secret input key material: whoever has it has the key. It
//! is only usable if it is the same every time, which RSASSA-PKCS1-v1_5
//! guarantees and RSASSA-PSS (randomised) does not. [`verify_pkcs1`] therefore
//! checks the signature as PKCS#1 v1.5 before a key is derived from it.

use windows::Win32::Security::Cryptography::{
    BCRYPT_HMAC_SHA256_ALG_HANDLE, BCRYPT_KEY_HANDLE, BCRYPT_PAD_PKCS1, BCRYPT_PKCS1_PADDING_INFO,
    BCRYPT_RSA_ALG_HANDLE, BCRYPT_RSAPUBLIC_BLOB, BCRYPT_SHA256_ALG_HANDLE,
    BCRYPT_SHA256_ALGORITHM, BCryptDestroyKey, BCryptHash, BCryptImportKeyPair,
    BCryptVerifySignature,
};
use windows::core::Result;
use zeroize::Zeroizing;

use crate::protected_key::{KeyName, KeySecret};

/// HKDF salt. Fixed and public; changing it changes every derived key.
const SALT: &[u8] = b"native-biometrics/key-bound/v1/hkdf";

/// The message Windows Hello signs for `name`. It need not be secret: without
/// the private key, which Windows uses only after its prompt, nobody can sign it.
pub(super) fn challenge(name: &KeyName) -> Vec<u8> {
    format!(
        "native-biometrics/key-bound/v1/challenge\0{}",
        name.as_str()
    )
    .into_bytes()
}

/// HKDF-SHA256 (RFC 5869) of the signature, bound to the key's name.
pub(super) fn derive(signature: &[u8], name: &KeyName) -> Result<KeySecret> {
    // Written straight into the secret, so no unwiped copy is left behind.
    let mut secret = KeySecret::new([0_u8; 32]);
    hkdf_sha256(
        SALT,
        signature,
        name.as_str().as_bytes(),
        secret.bytes_mut(),
    )?;
    Ok(secret)
}

/// HKDF-SHA256 for exactly one output block, so expand is a single HMAC over `info || 0x01`.
fn hkdf_sha256(salt: &[u8], ikm: &[u8], info: &[u8], out: &mut [u8; 32]) -> Result<()> {
    let mut prk = Zeroizing::new([0_u8; 32]);
    let block: Vec<u8> = info.iter().copied().chain([1]).collect();
    // SAFETY: the algorithm is a documented pseudo-handle; the slices are valid
    // and both outputs have SHA-256's 32 bytes.
    unsafe {
        BCryptHash(
            BCRYPT_HMAC_SHA256_ALG_HANDLE,
            Some(salt),
            ikm,
            prk.as_mut_slice(),
        )
        .ok()?;
        BCryptHash(
            BCRYPT_HMAC_SHA256_ALG_HANDLE,
            Some(prk.as_slice()),
            &block,
            out,
        )
        .ok()
    }
}

/// An imported key, released on drop.
struct ImportedKey(BCRYPT_KEY_HANDLE);

impl Drop for ImportedKey {
    fn drop(&mut self) {
        // SAFETY: the handle came from a successful CNG call and is destroyed once.
        let _ = unsafe { BCryptDestroyKey(self.0) };
    }
}

/// Succeeds only if `signature` is the RSASSA-PKCS1-v1_5 SHA-256 signature of
/// `message` under `public_key` (a `BCRYPT_RSAKEY_BLOB`).
pub(super) fn verify_pkcs1(public_key: &[u8], message: &[u8], signature: &[u8]) -> Result<()> {
    let mut digest = [0_u8; 32];
    let mut handle = BCRYPT_KEY_HANDLE::default();
    let padding = BCRYPT_PKCS1_PADDING_INFO {
        pszAlgId: BCRYPT_SHA256_ALGORITHM,
    };
    // SAFETY: documented pseudo-handles; every pointer is to a live local, the
    // padding struct is the one BCRYPT_PAD_PKCS1 asks for, and the key handle is
    // used only after a successful import.
    unsafe {
        BCryptHash(BCRYPT_SHA256_ALG_HANDLE, None, message, &mut digest).ok()?;
        BCryptImportKeyPair(
            BCRYPT_RSA_ALG_HANDLE,
            None,
            BCRYPT_RSAPUBLIC_BLOB,
            &raw mut handle,
            public_key,
            0,
        )
        .ok()?;
        let key = ImportedKey(handle);
        BCryptVerifySignature(
            key.0,
            Some((&raw const padding).cast()),
            &digest,
            signature,
            BCRYPT_PAD_PKCS1,
        )
        .ok()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hkdf_matches_rfc_5869() {
        // Appendix A.1, the first 32 of its 42 output bytes (the first block).
        let salt: Vec<u8> = (0x00..=0x0c).collect();
        let info: Vec<u8> = (0xf0..=0xf9).collect();
        let mut out = [0; 32];
        hkdf_sha256(&salt, &[0x0b; 22], &info, &mut out).unwrap();
        let expected = [
            0x3c, 0xb2, 0x5f, 0x25, 0xfa, 0xac, 0xd5, 0x7a, 0x90, 0x43, 0x4f, 0x64, 0xd0, 0x36,
            0x2f, 0x2a, 0x2d, 0x2d, 0x0a, 0x90, 0xcf, 0x1a, 0x5a, 0x4c, 0x5d, 0xb0, 0x2d, 0x56,
            0xec, 0xc4, 0xc5, 0xbf,
        ];
        assert_eq!(out, expected);
    }

    #[test]
    fn the_key_depends_on_the_signature_and_the_name() {
        let a = KeyName::new("app", "a").unwrap();
        let b = KeyName::new("app", "b").unwrap();
        let key = |signature: &[u8], name| *derive(signature, name).unwrap().bytes();
        assert_eq!(key(b"signature", &a), key(b"signature", &a));
        assert_ne!(key(b"signature", &a), key(b"signature", &b));
        assert_ne!(key(b"signature", &a), key(b"signaturE", &a));
        assert_ne!(challenge(&a), challenge(&b));
    }

    /// An RSA-2048 public key blob with a PKCS#1 and a PSS signature of `message`.
    fn sign_both_ways(message: &[u8]) -> (Vec<u8>, Vec<u8>, Vec<u8>) {
        use windows::Win32::Security::Cryptography::{
            BCRYPT_PAD_PSS, BCRYPT_PSS_PADDING_INFO, BCryptExportKey, BCryptFinalizeKeyPair,
            BCryptGenerateKeyPair, BCryptSignHash,
        };
        let mut digest = [0_u8; 32];
        let mut handle = BCRYPT_KEY_HANDLE::default();
        let mut blob = vec![0_u8; 1024];
        let (mut pkcs1, mut pss) = (vec![0_u8; 256], vec![0_u8; 256]);
        let mut written = 0;
        let pkcs1_info = BCRYPT_PKCS1_PADDING_INFO {
            pszAlgId: BCRYPT_SHA256_ALGORITHM,
        };
        let pss_info = BCRYPT_PSS_PADDING_INFO {
            pszAlgId: BCRYPT_SHA256_ALGORITHM,
            cbSalt: 32,
        };
        // SAFETY: test only; every pointer is to a live local.
        unsafe {
            BCryptHash(BCRYPT_SHA256_ALG_HANDLE, None, message, &mut digest)
                .ok()
                .unwrap();
            BCryptGenerateKeyPair(BCRYPT_RSA_ALG_HANDLE, &raw mut handle, 2048, 0)
                .ok()
                .unwrap();
            let key = ImportedKey(handle);
            BCryptFinalizeKeyPair(key.0, 0).ok().unwrap();
            BCryptSignHash(
                key.0,
                Some((&raw const pkcs1_info).cast()),
                &digest,
                Some(&mut pkcs1),
                &raw mut written,
                BCRYPT_PAD_PKCS1,
            )
            .ok()
            .unwrap();
            BCryptSignHash(
                key.0,
                Some((&raw const pss_info).cast()),
                &digest,
                Some(&mut pss),
                &raw mut written,
                BCRYPT_PAD_PSS,
            )
            .ok()
            .unwrap();
            BCryptExportKey(
                key.0,
                None,
                BCRYPT_RSAPUBLIC_BLOB,
                Some(&mut blob),
                &raw mut written,
                0,
            )
            .ok()
            .unwrap();
        }
        blob.truncate(usize::try_from(written).unwrap());
        (blob, pkcs1, pss)
    }

    #[test]
    fn only_a_deterministic_pkcs1_signature_is_accepted() {
        let message = b"challenge";
        let (public_key, pkcs1, pss) = sign_both_ways(message);
        assert!(verify_pkcs1(&public_key, message, &pkcs1).is_ok());
        assert!(verify_pkcs1(&public_key, b"another", &pkcs1).is_err());
        // PSS is randomised: a key derived from it could never be derived again.
        assert!(verify_pkcs1(&public_key, message, &pss).is_err());
        assert!(verify_pkcs1(b"not a key", message, &pkcs1).is_err());
    }
}
