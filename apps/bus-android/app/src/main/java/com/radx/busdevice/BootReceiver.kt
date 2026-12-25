package com.radx.busdevice

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/** After a restart or an update of the app, tracking goes on without anyone touching the phone. */
class BootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action == Intent.ACTION_BOOT_COMPLETED || intent.action == Intent.ACTION_MY_PACKAGE_REPLACED) TrackerService.start(context)
    }
}
