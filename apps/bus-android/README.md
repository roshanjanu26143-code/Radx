# RADX Bus for Android

The bus device app at `/bus-device` works in Chrome, but a browser stops reading the GPS when the screen goes off or another app is opened.
This small app shows the same page and does the GPS itself, in a foreground service. So a bus is also followed with the screen off, and tracking starts again after the phone restarts.

- `MainActivity` shows `https://radx-bus.vercel.app/bus-device` and nothing else, and offers it the bridge `RadxBus` (used in `src/transport2/device/tracker.ts`).
- `TrackerService` reads the satellite receiver, keeps every position in a database on the phone and sends them to `transport-api` in batches. Positions from mock location apps are left out.
- `BootReceiver` starts the service after a restart or an update.
- When the school revokes or replaces the phone, the key and the waiting positions are deleted.

There are no other libraries and no paid services.

## Getting the app

The workflow **Bus Android app** builds it on every change. The test version (`app-debug.apk`) is attached to each run, but each run signs it differently, so a newer one can only be installed after removing the older one.

For real use, make one signing key and keep it safe. Without it no update can ever be installed over the app:

```bash
keytool -genkeypair -v -keystore bus.jks -alias radxbus -keyalg RSA -keysize 4096 -validity 10000
base64 -w0 bus.jks
```

Add these repository secrets: `BUS_KEYSTORE_BASE64`, `BUS_KEYSTORE_PASSWORD` and `BUS_KEY_ALIAS`. Then run the workflow on `main`; the signed `app-release.apk` is attached.
Install that file on the phone of each bus. Publishing in the Play Store is optional and needs a Google Play developer account, which costs a one-time fee.

## First start on a phone

1. Open the app and scan the activation QR from Transport, Bus devices.
2. Allow the location, then choose **Allow all the time**.
3. Allow it to ignore battery optimisation. Some makers (Xiaomi, Oppo, Vivo, Realme) have an extra **Autostart** switch in the phone settings; turn it on.
