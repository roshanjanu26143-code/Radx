// RADX Acadamix for Windows. The window shows the Acadamix pages that were packed into this version.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod update;
mod wintrust;

use serde::Serialize;
use tauri::{
    menu::{Menu, MenuItem, PredefinedMenuItem, Submenu},
    webview::NewWindowResponse,
    AppHandle, Emitter, Manager, Url, WebviewUrl, WebviewWindowBuilder,
};
use tauri_plugin_opener::OpenerExt;

#[derive(Serialize)]
struct DesktopInfo {
    version: String,
    can_update: bool,
    release_api: &'static str,
}

#[tauri::command]
fn desktop_info(app: AppHandle) -> DesktopInfo {
    DesktopInfo { version: app.package_info().version.to_string(), can_update: update::can_update(&app), release_api: update::release_api() }
}

/// "1.0.0" for a Stable version, "1.0.0 Beta 1" or "1.0.0 Alpha 2" for a test version, so people always see which one is open.
fn version_label(version: &str) -> String {
    match version.split_once('-') {
        Some((number, test)) => match test.split_once('.') {
            Some(("beta", n)) => format!("{number} Beta {n}"),
            Some(("alpha", n)) => format!("{number} Alpha {n}"),
            _ => version.to_string(),
        },
        None => version.to_string(),
    }
}

fn is_app_page(url: &Url) -> bool {
    matches!(url.host_str(), Some("tauri.localhost")) || matches!(url.scheme(), "tauri" | "about" | "blob" | "data")
}
/// Web links open in the person's own browser, never inside the app.
fn open_outside(app: &AppHandle, url: &Url) {
    if matches!(url.scheme(), "https" | "mailto" | "tel") {
        let _ = app.opener().open_url(url.as_str(), None::<&str>);
    }
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _, _| {
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.unminimize();
                let _ = w.set_focus();
            }
        }))
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .invoke_handler(tauri::generate_handler![desktop_info, update::install_update])
        .setup(|app| {
            let handle = app.handle().clone();
            let help = Submenu::with_items(app, "Help", true, &[
                &MenuItem::with_id(app, "check", "Check for updates", true, None::<&str>)?,
                &MenuItem::with_id(app, "about", "About RADX Acadamix", true, None::<&str>)?,
            ])?;
            let file = Submenu::with_items(app, "File", true, &[&PredefinedMenuItem::quit(app, Some("Exit"))?])?;
            let menu = Menu::with_items(app, &[&file, &help])?;

            let (nav, popup) = (handle.clone(), handle.clone());
            WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))
                .title(format!("RADX Acadamix {}", version_label(&handle.package_info().version.to_string())))
                .inner_size(1360.0, 860.0)
                .min_inner_size(960.0, 640.0)
                .maximized(true)
                .use_https_scheme(true)
                .menu(menu)
                .on_navigation(move |url| {
                    let ours = is_app_page(url);
                    if !ours { open_outside(&nav, url) }
                    ours
                })
                // Documents open an empty window first and load into it afterwards.
                .on_new_window(move |url, _| {
                    if is_app_page(&url) { return NewWindowResponse::Allow }
                    open_outside(&popup, &url);
                    NewWindowResponse::Deny
                })
                .build()?;
            app.on_menu_event(|app, event| {
                let _ = app.emit("radx-menu", event.id().as_ref());
            });

            #[cfg(feature = "selftest")]
            if std::env::var("RADX_SELFTEST").as_deref() == Ok("update") {
                tauri::async_runtime::spawn(async move {
                    let result = update::install(handle.clone(), "stable".into(), None, |_| {}).await;
                    let text = match result { Ok(()) => "ok".to_string(), Err(f) => format!("{}: {}", f.code, f.detail) };
                    let _ = std::fs::write(std::env::temp_dir().join("radx-selftest.txt"), text);
                    handle.exit(0);
                });
            }
            #[cfg(feature = "selftest")]
            if std::env::var("RADX_SELFTEST").as_deref() == Ok("documents") {
                let window = app.get_webview_window("main").expect("the main window exists");
                std::thread::spawn(move || {
                    let wait = |s| std::thread::sleep(std::time::Duration::from_secs(s));
                    wait(10);
                    let _ = window.eval(include_str!("../../tests/documents.js"));
                    wait(14);
                    let _ = window.eval_with_callback("window.__radxTest", |text| {
                        let _ = std::fs::write(std::env::temp_dir().join("radx-selftest.txt"), text);
                    });
                });
            }
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("RADX Acadamix could not start");
}
