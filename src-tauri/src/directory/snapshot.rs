//! The copy of the directory Canopy keeps in memory while it runs.
//!
//! It is read over LDAP, never written to disk, and gone when Canopy closes.
//! Lists and counts are answered from it. Opening one record and every change
//! still go to AD.

use std::collections::{HashMap, HashSet};
use std::sync::{mpsc, Arc, Mutex, MutexGuard};
use std::thread;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use super::answers::Folders;
use super::ldap::{escape, Ldap, Row, Scope};
use super::model::*;
use super::text::fold;

/// How old the copy may get before it is read again.
const REREAD_AFTER: Duration = Duration::from_secs(3 * 60);
/// The oldest copy a list may be answered from. It only gets this old when
/// Canopy was out of sight, or LDAP stopped answering.
const TOO_OLD: Duration = Duration::from_secs(10 * 60);
/// After LDAP fails, how long the PowerShell reads take over before it is
/// tried again.
const REST_AFTER_FAILURE: Duration = Duration::from_secs(60);

#[derive(Clone, Debug, Default)]
pub struct Snapshot {
    pub server: String,
    pub base: String,
    pub people: Vec<Person>,
    pub computers: Vec<Computer>,
    pub groups: Vec<Group>,
    /// Every folder people, computers and groups can be in, folded.
    pub folders: HashSet<String>,
    /// Milliseconds since 1970.
    pub read_at: i64,
}

impl Snapshot {
    fn same_records(&self, other: &Self) -> bool {
        self.people == other.people
            && self.computers == other.computers
            && self.groups == other.groups
            && self.folders == other.folders
    }

    /// Whether every folder Settings limits Canopy to is still there.
    pub fn knows(&self, folders: &Folders) -> bool {
        folders.all_in(&self.folders)
    }
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Kind {
    Person,
    Computer,
    Group,
}

struct State {
    snapshot: Option<Arc<Snapshot>>,
    read: Option<Instant>,
    failed: Option<(String, Instant)>,
    /// Goes up with every change Canopy makes, so a full read that started
    /// before a change never replaces what was read after it.
    edits: u64,
    /// Goes up whenever a list could come out differently, so the screens
    /// know when to ask again.
    version: u64,
}

static STATE: Mutex<State> = Mutex::new(State {
    snapshot: None,
    read: None,
    failed: None,
    edits: 0,
    version: 0,
});
/// Held for the length of a full read, so only one runs at a time.
static READING: Mutex<()> = Mutex::new(());

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    // The data is replaced whole, so a panic elsewhere cannot leave it half done.
    mutex.lock().unwrap_or_else(|e| e.into_inner())
}

fn held(server: &str) -> Option<(Arc<Snapshot>, Instant)> {
    let state = lock(&STATE);
    let snapshot = state.snapshot.as_ref()?;
    snapshot
        .server
        .eq_ignore_ascii_case(server)
        .then(|| (snapshot.clone(), state.read.unwrap_or_else(Instant::now)))
}

/// The copy for this domain controller, read now if there is none or it is
/// too old.
pub fn current(server: &str) -> Result<Arc<Snapshot>, String> {
    let usable = || held(server).filter(|(_, read)| read.elapsed() < TOO_OLD);
    if let Some((snapshot, _)) = usable() {
        return Ok(snapshot);
    }
    let _reading = lock(&READING);
    if let Some((snapshot, _)) = usable() {
        return Ok(snapshot);
    }
    let resting = lock(&STATE)
        .failed
        .as_ref()
        .is_some_and(|(s, at)| s.eq_ignore_ascii_case(server) && at.elapsed() < REST_AFTER_FAILURE);
    if resting {
        return Err("LDAP did not answer a moment ago".to_string());
    }
    read_and_keep(server)
}

/// Reads everything again now.
pub fn reread(server: &str) -> Result<Arc<Snapshot>, String> {
    let asked = Instant::now();
    let _reading = lock(&READING);
    // Another caller may have finished a read that began after this one asked.
    if let Some((snapshot, read)) = held(server) {
        if read >= asked {
            return Ok(snapshot);
        }
    }
    read_and_keep(server)
}

/// Reads everything again because someone asked for it. If that fails the copy
/// goes, so the screens never show old data as new.
pub fn refresh(server: &str) -> bool {
    let fresh = reread(server).is_ok();
    if !fresh {
        forget(&mut lock(&STATE));
    }
    fresh
}

fn read_and_keep(server: &str) -> Result<Arc<Snapshot>, String> {
    for _ in 0..3 {
        let edits = lock(&STATE).edits;
        let started = Instant::now();
        let result = load(server);
        let mut state = lock(&STATE);
        match result {
            Ok(snapshot) if state.edits == edits => {
                let same = state
                    .snapshot
                    .as_ref()
                    .is_some_and(|old| old.same_records(&snapshot));
                if !same {
                    state.version += 1;
                }
                let snapshot = Arc::new(snapshot);
                state.snapshot = Some(snapshot.clone());
                state.read = Some(started);
                state.failed = None;
                return Ok(snapshot);
            }
            // Something was changed while reading: read again.
            Ok(_) => {}
            Err(error) => {
                state.failed = Some((server.to_string(), Instant::now()));
                return Err(error);
            }
        }
    }
    Err("The directory kept changing while it was being read".to_string())
}

pub struct Pulse {
    pub read_at: i64,
    pub version: u64,
}

/// Keeps the copy fresh. Checks lockouts every time, and reads everything
/// again once the copy is a few minutes old.
pub fn pulse(server: &str) -> Result<Pulse, String> {
    let read_at = match held(server) {
        None => current(server)?.read_at,
        Some((_, read)) if read.elapsed() >= REREAD_AFTER => reread(server)?.read_at,
        Some((copy, _)) => {
            check_lockouts(server)?;
            copy.read_at
        }
    };
    let version = lock(&STATE).version;
    Ok(Pulse { read_at, version })
}

const LOCKOUT_ATTRIBUTES: &[&str] = &[
    "distinguishedName",
    "lockoutTime",
    "msDS-User-Account-Control-Computed",
];

fn check_lockouts(server: &str) -> Result<(), String> {
    let (edits, read, base) = {
        let state = lock(&STATE);
        match &state.snapshot {
            Some(s) if s.server.eq_ignore_ascii_case(server) => {
                (state.edits, state.read, s.base.clone())
            }
            _ => return Ok(()),
        }
    };
    // A lockout that ran out keeps its time, so AD's own answer decides.
    let mut locked = HashMap::new();
    Ldap::open(server)?.search(
        &base,
        Scope::Subtree,
        "(&(objectCategory=person)(objectClass=user)(lockoutTime>=1))",
        LOCKOUT_ATTRIBUTES,
        |row| {
            let flags = row
                .number("msDS-User-Account-Control-Computed")
                .unwrap_or(0);
            if flags & 0x10 != 0 {
                locked.insert(
                    row.text("distinguishedName").unwrap_or_default(),
                    from_file_time(row.number("lockoutTime")),
                );
            }
        },
    )?;

    let mut state = lock(&STATE);
    // Something newer arrived while this was asking.
    if state.edits != edits || state.read != read {
        return Ok(());
    }
    if let Some(s) = &mut state.snapshot {
        if apply_lockouts(s, &locked) {
            state.version += 1;
        }
    }
    Ok(())
}

fn apply_lockouts(snapshot: &mut Arc<Snapshot>, locked: &HashMap<String, Option<i64>>) -> bool {
    let differs = |p: &Person| match locked.get(&p.dn) {
        Some(at) => !p.locked || p.locked_at != *at,
        None => p.locked,
    };
    if !snapshot.people.iter().any(differs) {
        return false;
    }
    for person in &mut Arc::make_mut(snapshot).people {
        match locked.get(&person.dn) {
            Some(at) => {
                person.locked = true;
                person.locked_at = *at;
            }
            None => person.locked = false,
        }
    }
    true
}

/// How long a finished change waits for its record to be read again.
const REREAD_ONE: Duration = Duration::from_secs(4);

/// Passes on the result of a change, after reading the changed record again so
/// the lists show it at once. A change that failed is read again too, because
/// AD may have made part of it.
pub async fn after_change(
    done: Result<String, String>,
    server: String,
    kind: Kind,
    account: String,
) -> Result<String, String> {
    let _ = super::off_thread(move || {
        let (tell, told) = mpsc::channel();
        thread::spawn(move || {
            changed(&server, kind, &account);
            let _ = tell.send(());
        });
        if told.recv_timeout(REREAD_ONE).is_err() {
            // Too slow. The next list reads everything instead.
            forget(&mut lock(&STATE));
        }
        Ok(())
    })
    .await;
    done
}

fn forget(state: &mut State) {
    state.snapshot = None;
    state.edits += 1;
    state.version += 1;
}

/// Reads one record again. If that fails, the next list reads everything.
fn changed(server: &str, kind: Kind, account: &str) {
    let (edits, base) = {
        let mut state = lock(&STATE);
        state.edits += 1;
        match &state.snapshot {
            Some(s) if s.server.eq_ignore_ascii_case(server) => (state.edits, s.base.clone()),
            _ => return,
        }
    };
    let fresh = Ldap::open(server).and_then(|ldap| read_one(&ldap, &base, kind, account));
    let mut state = lock(&STATE);
    // Another change came in between, and this record may be the older one.
    let overtaken = state.edits != edits;
    match (fresh, &mut state.snapshot) {
        (Ok(record), Some(s)) if !overtaken => {
            put(Arc::make_mut(s), record);
            state.edits += 1;
            state.version += 1;
        }
        _ => forget(&mut state),
    }
}

enum Record {
    Person(Box<Person>),
    Computer(Box<Computer>),
    Group(Box<Group>),
}

fn read_one(ldap: &Ldap, base: &str, kind: Kind, account: &str) -> Result<Record, String> {
    let value = escape(account);
    let missing = || "The changed record was not found".to_string();
    match kind {
        Kind::Person => {
            let filter = format!("(&{PEOPLE_FILTER}(sAMAccountName={value}))");
            let mut found = None;
            ldap.search(base, Scope::Subtree, &filter, PERSON_ATTRIBUTES, |row| {
                found = Some(Person::read(&row));
            })?;
            found.map(|p| Record::Person(Box::new(p)))
        }
        Kind::Computer => {
            let filter = format!("(&{COMPUTER_FILTER}(sAMAccountName={value}))");
            let mut found = None;
            ldap.search(base, Scope::Subtree, &filter, COMPUTER_ATTRIBUTES, |row| {
                found = Some(Computer::read(&row));
            })?;
            found.map(|c| Record::Computer(Box::new(c)))
        }
        Kind::Group => {
            let filter = format!("(&{GROUP_FILTER}(sAMAccountName={value}))");
            read_groups(ldap, base, &filter)?
                .pop()
                .map(|g| Record::Group(Box::new(g)))
        }
    }
    .ok_or_else(missing)
}

fn put(snapshot: &mut Snapshot, record: Record) {
    fn replace<T>(list: &mut Vec<T>, item: T, same: impl Fn(&T) -> bool) {
        match list.iter_mut().find(|old| same(old)) {
            Some(old) => *old = item,
            None => list.push(item),
        }
    }
    match record {
        Record::Person(p) => {
            let sam = p.sam.clone();
            replace(&mut snapshot.people, *p, |o| {
                o.sam.eq_ignore_ascii_case(&sam)
            });
        }
        Record::Computer(c) => {
            let sam = c.sam.clone();
            replace(&mut snapshot.computers, *c, |o| {
                o.sam.eq_ignore_ascii_case(&sam)
            });
        }
        Record::Group(g) => {
            let sam = g.sam.clone();
            replace(&mut snapshot.groups, *g, |o| {
                o.sam.eq_ignore_ascii_case(&sam)
            });
        }
    }
}

fn read_groups(ldap: &Ldap, base: &str, filter: &str) -> Result<Vec<Group>, String> {
    let mut groups = Vec::new();
    let mut unfinished = Vec::new();
    ldap.search(base, Scope::Subtree, filter, GROUP_ATTRIBUTES, |row| {
        let (group, more) = Group::read(&row);
        if let Some(from) = more {
            unfinished.push((groups.len(), from));
        }
        groups.push(group);
    })?;
    for (at, from) in unfinished {
        groups[at].members = count_members(ldap, &groups[at].dn, from).ok();
    }
    Ok(groups)
}

/// Goes on counting the members of a group too big for one answer.
fn count_members(ldap: &Ldap, dn: &str, mut from: usize) -> Result<usize, String> {
    loop {
        let attribute = format!("member;range={from}-*");
        let mut next = None;
        let mut seen = 0;
        ldap.search(
            dn,
            Scope::Base,
            "(objectClass=*)",
            &[&attribute],
            |row: Row<'_>| {
                let part = row.count("member");
                seen = part.seen;
                next = part.more;
            },
        )?;
        from += seen;
        match next {
            Some(_) if seen > 0 => {}
            _ => return Ok(from),
        }
    }
}

fn load(server: &str) -> Result<Snapshot, String> {
    let ldap = Ldap::open(server)?;
    let base = ldap
        .read("", &["defaultNamingContext"])?
        .pop()
        .flatten()
        .ok_or("The domain controller did not name its domain")?;
    let read_at = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_millis() as i64);

    let mut folders = HashSet::from([fold(&base)]);
    ldap.search(
        &base,
        Scope::Subtree,
        "(|(objectCategory=organizationalUnit)(objectCategory=container))",
        &["distinguishedName"],
        |row| folders.extend(row.text("distinguishedName").map(|dn| fold(&dn))),
    )?;

    let gone = |_| "A read stopped unexpectedly".to_string();
    let (people, computers, groups) = thread::scope(|scope| {
        let computers = scope.spawn(|| {
            let mut list = Vec::new();
            Ldap::open(server)?.search(
                &base,
                Scope::Subtree,
                COMPUTER_FILTER,
                COMPUTER_ATTRIBUTES,
                |row| list.push(Computer::read(&row)),
            )?;
            Ok::<_, String>(list)
        });
        let groups = scope.spawn(|| read_groups(&Ldap::open(server)?, &base, GROUP_FILTER));
        let mut people = Vec::new();
        ldap.search(
            &base,
            Scope::Subtree,
            PEOPLE_FILTER,
            PERSON_ATTRIBUTES,
            |row| people.push(Person::read(&row)),
        )?;
        Ok::<_, String>((
            people,
            computers.join().map_err(gone)??,
            groups.join().map_err(gone)??,
        ))
    })?;

    Ok(Snapshot {
        server: server.to_string(),
        base,
        people,
        computers,
        groups,
        folders,
        read_at,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn person(sam: &str) -> Person {
        Person {
            name: sam.to_string(),
            sam: sam.to_string(),
            dn: format!("CN={sam},OU=Sales,DC=lakeside,DC=example"),
            enabled: true,
            ..Person::default()
        }
        .indexed(None)
    }

    #[test]
    fn a_folder_that_is_gone_is_not_answered_from_memory() {
        let snapshot = Snapshot {
            folders: HashSet::from([fold("OU=Sales,DC=lakeside,DC=example")]),
            ..Snapshot::default()
        };
        let knows = |scopes: &[&str]| {
            snapshot.knows(&Folders::from(&serde_json::json!({ "ouScopes": scopes })))
        };
        assert!(knows(&[]));
        assert!(knows(&["ou=sales,dc=lakeside,dc=example"]));
        assert!(!knows(&[
            "OU=Sales,DC=lakeside,DC=example",
            "OU=Old,DC=lakeside,DC=example"
        ]));
    }

    #[test]
    fn lockouts_turn_on_and_off() {
        let mut snapshot = Arc::new(Snapshot {
            people: vec![person("aalder"), person("bbrooks")],
            ..Snapshot::default()
        });
        let locked = HashMap::from([(snapshot.people[1].dn.clone(), Some(5))]);

        assert!(apply_lockouts(&mut snapshot, &locked));
        assert!(!snapshot.people[0].locked);
        assert!(snapshot.people[1].locked);
        assert_eq!(snapshot.people[1].locked_at, Some(5));
        assert!(!apply_lockouts(&mut snapshot, &locked), "nothing new");

        assert!(apply_lockouts(&mut snapshot, &HashMap::new()));
        assert!(!snapshot.people[1].locked);
    }

    #[test]
    fn a_change_keeps_its_own_result() {
        let run = |done| {
            tauri::async_runtime::block_on(after_change(
                done,
                "dc.lakeside.example".to_string(),
                Kind::Person,
                "aalder".to_string(),
            ))
        };
        assert_eq!(run(Ok("done".to_string())), Ok("done".to_string()));
        assert_eq!(run(Err("no".to_string())), Err("no".to_string()));
    }

    #[test]
    fn a_changed_record_takes_the_place_of_the_old_one() {
        let mut snapshot = Snapshot {
            people: vec![person("aalder"), person("bbrooks")],
            ..Snapshot::default()
        };
        let mut moved = person("AALDER");
        moved.dn = "CN=aalder,OU=Support,DC=lakeside,DC=example".to_string();
        put(&mut snapshot, Record::Person(Box::new(moved)));
        assert_eq!(snapshot.people.len(), 2);
        assert!(snapshot.people[0].dn.contains("OU=Support"));

        put(&mut snapshot, Record::Person(Box::new(person("cmarsh"))));
        assert_eq!(snapshot.people.len(), 3);
    }
}
