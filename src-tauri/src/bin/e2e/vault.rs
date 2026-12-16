//! A temporary HOME does not isolate the OS keyring. Keep E2E credentials
//! inside this host process and allow a locked launch for recovery tests.
use keyring::credential::{Credential, CredentialApi, CredentialBuilderApi};
use keyring::{Error, Result};
use std::any::Any;
use std::collections::HashMap;
use std::sync::{Arc, Mutex};

type Secrets = Arc<Mutex<HashMap<(String, String), Vec<u8>>>>;
struct Builder(Secrets);
struct Entry(Secrets, (String, String));

pub(super) fn install() {
    keyring::set_default_credential_builder(Box::new(Builder(Secrets::default())));
}

impl CredentialBuilderApi for Builder {
    fn build(&self, _: Option<&str>, service: &str, user: &str) -> Result<Box<Credential>> {
        if std::env::var_os("CENTURY_E2E_LOCKED_VAULT").is_some() {
            return Err(Error::NoEntry);
        }
        Ok(Box::new(Entry(
            self.0.clone(),
            (service.into(), user.into()),
        )))
    }

    fn as_any(&self) -> &dyn Any {
        self
    }
}

impl CredentialApi for Entry {
    fn get_secret(&self) -> Result<Vec<u8>> {
        self.0
            .lock()
            .unwrap()
            .get(&self.1)
            .cloned()
            .ok_or(Error::NoEntry)
    }

    fn set_secret(&self, secret: &[u8]) -> Result<()> {
        self.0
            .lock()
            .unwrap()
            .insert(self.1.clone(), secret.to_vec());
        Ok(())
    }

    fn delete_credential(&self) -> Result<()> {
        self.0
            .lock()
            .unwrap()
            .remove(&self.1)
            .ok_or(Error::NoEntry)?;
        Ok(())
    }

    fn as_any(&self) -> &dyn Any {
        self
    }
}
