package ru.lifediary.personal;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

public final class ReminderReceiver extends BroadcastReceiver {
    @Override public void onReceive(Context context, Intent intent) {
        Reminders reminders = new Reminders(context);
        String action = intent.getAction();
        if (Reminders.ALARM_ACTION.equals(action)) {
            reminders.deliver();
        } else if (Intent.ACTION_BOOT_COMPLETED.equals(action) || Intent.ACTION_MY_PACKAGE_REPLACED.equals(action)) {
            reminders.restore();
        }
    }
}
