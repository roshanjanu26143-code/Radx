//! Updates. The pages only ask for an update; every check happens here:
//!  1. the RADX server says which version this copy may install (published, right channel, newer than this one);
//!  2. the downloaded file must carry a valid RADX update signature (Ed25519, checked by the Tauri updater);
//!  3. its SHA-256 must be the one stored with the release;
//!  4. a release that RADX published as signed must also have a signature that Windows trusts.
//! If any step fails nothing is run and the installed version keeps working.
use serde::Serialize;
use sha2::{Digest, Sha256};
use tauri::{ipc::Channel, AppHandle};
use tauri_plugin_updater::UpdaterExt;
use url::Url;

/// Address of the RADX release service. Set when the app is built.
const RELEASE_API: &str = match option_env!("RADX_RELEASE_API") {
    Some(url) => url,
    None => "https://rofbsjdsxqwbccnoyvyp.supabase.co/functions/v1/radx-site",
};
const PRODUCT: &str = "acadamix";

#[derive(Clone, Serialize)]
#[serde(tag = "step", rename_all = "lowercase")]
pub enum Step {
    Downloading { received: u64, total: Option<u64> },
    Checking,
    Installing,
}

/// Fixed codes. The pages turn them into plain sentences.
#[derive(Debug, Serialize)]
pub struct Failure {
    pub code: &'static str,
    pub detail: String,
}
fn fail<E: std::fmt::Display>(code: &'static str) -> impl FnOnce(E) -> Failure {
    move |e| Failure { code, detail: e.to_string() }
}

pub fn can_update(app: &AppHandle) -> bool {
    let key = app.config().plugins.0.get("updater").and_then(|u| u.get("pubkey")).and_then(|k| k.as_str());
    key.is_some_and(|k| !k.is_empty())
}
pub fn release_api() -> &'static str {
    RELEASE_API
}

pub async fn install(app: AppHandle, channel: String, tester: Option<String>, on_step: impl Fn(Step) + Send + Sync + 'static) -> Result<(), Failure> {
    if !can_update(&app) {
        return Err(Failure { code: "development_build", detail: String::new() });
    }
    let mut manifest = Url::parse(RELEASE_API).map_err(fail("not_available"))?;
    manifest
        .path_segments_mut()
        .map_err(|_| Failure { code: "not_available", detail: "release address".into() })?
        .extend(["manifest", PRODUCT, &app.package_info().version.to_string()]);
    manifest.query_pairs_mut().append_pair("channel", &channel);

    let mut builder = app.updater_builder().endpoints(vec![manifest]).map_err(fail("not_available"))?;
    if let Some(code) = tester.filter(|c| !c.is_empty()) {
        builder = builder.header("x-radx-tester", code).map_err(fail("not_available"))?;
    }
    let update = builder.build().map_err(fail("not_available"))?.check().await.map_err(fail("no_connection"))?;
    let Some(update) = update else {
        return Err(Failure { code: "up_to_date", detail: String::new() });
    };

    let mut received = 0u64;
    let bytes = update
        .download(|chunk, total| { received += chunk as u64; on_step(Step::Downloading { received, total }) }, || {})
        .await
        .map_err(|e| match e {
            tauri_plugin_updater::Error::Minisign(_) | tauri_plugin_updater::Error::Base64(_) | tauri_plugin_updater::Error::SignatureUtf8(_) => fail("bad_signature")(e),
            _ => fail("download_failed")(e),
        })?;

    on_step(Step::Checking);
    let expected = update.raw_json.get("sha256").and_then(|v| v.as_str()).unwrap_or_default().to_ascii_lowercase();
    let actual: String = Sha256::digest(&bytes).iter().map(|b| format!("{b:02x}")).collect();
    if expected != actual {
        return Err(Failure { code: "bad_checksum", detail: actual });
    }
    // Missing means signed: a server answer without this field must never lower the check.
    if update.raw_json.get("signed").and_then(|v| v.as_bool()).unwrap_or(true) {
        crate::wintrust::check(&bytes).map_err(fail("bad_publisher"))?;
    }

    on_step(Step::Installing);
    // On Windows this starts the installer and closes the app. The installer opens the new version afterwards.
    update.install(bytes).map_err(fail("install_failed"))
}

#[tauri::command]
pub async fn install_update(app: AppHandle, channel: String, tester: Option<String>, on_step: Channel<Step>) -> Result<(), Failure> {
    install(app, channel, tester, move |s| { let _ = on_step.send(s); }).await
}
