//! Stops the window being closed, reloaded or moved to another page while the installer writes
//! firmware, which could leave a board unable to start until it is reinstalled. A browser asks this
//! itself from the page's `beforeunload` handler; the system webviews do not on every system, and
//! none does when the window closes. The installer says when with `hold_page`
//! (agents/flasher/main.ts), and serial-shim.ts asks the question.

use std::sync::Mutex;
use tauri::{AppHandle, Manager, Url};

/// What the user was doing when the page was held.
#[derive(Clone, Debug, PartialEq)]
pub enum Leave {
    Open(Url),
    Quit,
}

#[derive(Default)]
struct State {
    held: bool,
    waiting: Option<Leave>,
}

#[derive(Default)]
pub struct Hold(Mutex<State>);

impl Hold {
    fn set(&self, on: bool) {
        if let Ok(mut state) = self.0.lock() {
            state.held = on;
            state.waiting = None;
        }
    }

    /// True if leaving has to wait for an answer.
    fn stops(&self, leave: Leave) -> bool {
        match self.0.lock() {
            Ok(mut state) if state.held => {
                state.waiting = Some(leave);
                true
            }
            _ => false,
        }
    }

    /// The user chose to leave anyway, so the page is no longer held.
    fn release(&self) -> Option<Leave> {
        let mut state = self.0.lock().ok()?;
        state.held = false;
        state.waiting.take()
    }
}

/// Whether the app may leave the page now. If not, the page asks the user.
pub fn may_leave(app: &AppHandle, leave: Leave) -> bool {
    if !app.state::<Hold>().stops(leave) {
        return true;
    }
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.eval("window.dispatchEvent(new Event('reaper-leave'))");
    }
    false
}

#[tauri::command]
pub fn hold_page(on: bool, hold: tauri::State<'_, Hold>) {
    hold.set(on);
}

#[tauri::command]
pub fn leave_anyway(app: AppHandle, hold: tauri::State<'_, Hold>) {
    match hold.release() {
        Some(Leave::Open(url)) => {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.navigate(url);
            }
        }
        Some(Leave::Quit) => app.exit(0),
        None => {}
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn leaving_waits_only_while_held() {
        let hold = Hold::default();
        assert!(!hold.stops(Leave::Quit));
        hold.set(true);
        assert!(hold.stops(Leave::Quit));
        assert_eq!(hold.release(), Some(Leave::Quit));
        assert!(!hold.stops(Leave::Quit));
    }

    #[test]
    fn finishing_the_install_forgets_the_question() {
        let hold = Hold::default();
        hold.set(true);
        assert!(hold.stops(Leave::Quit));
        hold.set(false);
        assert_eq!(hold.release(), None);
    }
}
