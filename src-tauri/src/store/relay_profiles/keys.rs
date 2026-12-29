//! Relay keys already read from the OS vault, kept in memory while the program runs.
//!
//! macOS asks the person before a new build may read a saved key, once for every read. Sync
//! reads the key for each request, on several threads, so the question came back without end.
//! Here one read runs at a time per profile and the others wait for its answer.
//!
//! A key belongs to one generation of its profile. Every change of a profile raises its
//! generation, also from another process, so a replaced key is never used again.
use super::{Device, Result, Vault, LOCKED};
use std::collections::HashMap;
use std::sync::{Arc, LazyLock, Mutex};
use std::time::{Duration, Instant};

/// After a refusal the vault is left alone this long. Retry on the profile asks at once,
/// because it raises the generation.
const REFUSED_FOR: Duration = Duration::from_secs(60);

enum Answer {
    Key(String),
    Refused(Instant),
}

type Slot = Arc<Mutex<Option<(i64, Answer)>>>;

#[derive(Default)]
struct Keys(Mutex<HashMap<String, Slot>>);

static KEYS: LazyLock<Keys> = LazyLock::new(Keys::default);

pub(super) fn read(id: &str, generation: i64) -> Result<String> {
    KEYS.read(&Device, id, generation, REFUSED_FOR)
}

pub(super) fn remember(id: &str, generation: i64, key: &str) {
    KEYS.remember(id, generation, key);
}

pub(super) fn forget(id: &str) {
    KEYS.forget(id);
}

impl Keys {
    fn read(&self, vault: &dyn Vault, id: &str, generation: i64, refused_for: Duration) -> Result<String> {
        let slot = self.0.lock().map_err(|_| LOCKED)?.entry(id.into()).or_default().clone();
        // Held during the vault read: that is what makes the others wait instead of asking.
        let mut known = slot.lock().map_err(|_| LOCKED)?;
        match &*known {
            Some((g, Answer::Key(key))) if *g == generation => return Ok(key.clone()),
            Some((g, Answer::Refused(at))) if *g == generation && at.elapsed() < refused_for => {
                return Err(LOCKED.into())
            }
            _ => (),
        }
        let result = vault.read(id);
        let answer = match &result {
            Ok(key) => Answer::Key(key.clone()),
            Err(_) => Answer::Refused(Instant::now()),
        };
        *known = Some((generation, answer));
        result
    }

    /// A new slot, not the old one: a read of the old generation may still hold that.
    fn remember(&self, id: &str, generation: i64, key: &str) {
        if let Ok(mut keys) = self.0.lock() {
            let known = Some((generation, Answer::Key(key.into())));
            keys.insert(id.into(), Arc::new(Mutex::new(known)));
        }
    }

    fn forget(&self, id: &str) {
        if let Ok(mut keys) = self.0.lock() {
            keys.remove(id);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicUsize, Ordering::SeqCst};

    /// A vault that takes a moment, like a person answering, and counts its questions.
    #[derive(Default)]
    struct Asking {
        asked: AtomicUsize,
        key: Mutex<Option<String>>,
    }

    impl Asking {
        fn with(key: &str) -> Self {
            Asking { key: Mutex::new(Some(key.into())), ..Default::default() }
        }
        fn asked(&self) -> usize {
            self.asked.load(SeqCst)
        }
    }

    impl Vault for Asking {
        fn read(&self, _: &str) -> Result<String> {
            self.asked.fetch_add(1, SeqCst);
            std::thread::sleep(Duration::from_millis(40));
            self.key.lock().unwrap().clone().ok_or_else(|| LOCKED.into())
        }
        fn write(&self, _: &str, key: &str) -> Result<()> {
            *self.key.lock().unwrap() = Some(key.into());
            Ok(())
        }
        fn delete(&self, _: &str) -> Result<()> {
            *self.key.lock().unwrap() = None;
            Ok(())
        }
    }

    fn eight_at_once(keys: &Keys, vault: &Asking) -> Vec<Option<String>> {
        std::thread::scope(|s| {
            let all: Vec<_> = (0..8)
                .map(|_| s.spawn(|| keys.read(vault, "a", 1, REFUSED_FOR).ok()))
                .collect();
            all.into_iter().map(|t| t.join().unwrap()).collect()
        })
    }

    #[test]
    fn many_syncs_ask_the_vault_once() {
        let (keys, vault) = (Keys::default(), Asking::with("k1"));
        assert_eq!(eight_at_once(&keys, &vault), vec![Some("k1".to_owned()); 8]);
        assert_eq!(vault.asked(), 1);
    }

    #[test]
    fn a_refusal_answers_everyone_who_waits() {
        let (keys, vault) = (Keys::default(), Asking::default());
        assert_eq!(eight_at_once(&keys, &vault), vec![None; 8]);
        assert_eq!(vault.asked(), 1);
        // Allowed later: Retry raises the generation and is not held back.
        vault.write("a", "k1").unwrap();
        assert!(keys.read(&vault, "a", 1, REFUSED_FOR).is_err());
        assert_eq!(keys.read(&vault, "a", 2, REFUSED_FOR).unwrap(), "k1");
        assert_eq!(vault.asked(), 2);
    }

    #[test]
    fn a_key_checked_by_retry_is_not_asked_for_again() {
        let (keys, vault) = (Keys::default(), Asking::default());
        assert!(keys.read(&vault, "a", 1, REFUSED_FOR).is_err());
        keys.remember("a", 2, "k1");
        assert_eq!(keys.read(&vault, "a", 2, REFUSED_FOR).unwrap(), "k1");
        assert_eq!(vault.asked(), 1);
    }

    #[test]
    fn a_refusal_ends_after_its_time() {
        let (keys, vault) = (Keys::default(), Asking::default());
        assert!(keys.read(&vault, "a", 1, Duration::ZERO).is_err());
        vault.write("a", "k1").unwrap();
        assert_eq!(keys.read(&vault, "a", 1, Duration::ZERO).unwrap(), "k1");
    }

    #[test]
    fn a_changed_or_removed_key_is_not_used_again() {
        let (keys, vault) = (Keys::default(), Asking::with("old"));
        assert_eq!(keys.read(&vault, "a", 1, REFUSED_FOR).unwrap(), "old");
        vault.write("a", "new").unwrap();
        assert_eq!(keys.read(&vault, "a", 2, REFUSED_FOR).unwrap(), "new");
        vault.delete("a").unwrap();
        keys.forget("a");
        assert!(keys.read(&vault, "a", 2, REFUSED_FOR).is_err());
    }
}
