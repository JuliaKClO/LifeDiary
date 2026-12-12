package ru.lifediary.personal;

import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.IOException;
import java.util.LinkedHashMap;
import java.util.Map;

// Activity and receiver use the main thread in the same process, serializing changes with delivery.
final class Reminders {
    static final String ALARM_ACTION = "ru.lifediary.personal.REMINDER_DUE";
    private static final String CHANNEL = "task-reminders";
    private static final String PENDING = "items";
    private static final int NOTICE_ID = 1;
    private final Context context;
    private final NotificationManager notifications;
    private final AlarmManager alarms;
    private final SharedPreferences storage;

    Reminders(Context context) {
        this.context = context.getApplicationContext();
        notifications = context.getSystemService(NotificationManager.class);
        alarms = context.getSystemService(AlarmManager.class);
        storage = context.getSharedPreferences("reminders", Context.MODE_PRIVATE);
        notifications.createNotificationChannel(new NotificationChannel(CHANNEL,
                context.getText(R.string.reminders), NotificationManager.IMPORTANCE_DEFAULT));
    }

    boolean enabled() {
        return notifications.areNotificationsEnabled()
                && notifications.getNotificationChannel(CHANNEL).getImportance() != NotificationManager.IMPORTANCE_NONE;
    }

    int replace(JSONArray items) throws JSONException, IOException {
        Map<String, Reminder> previous = read();
        Map<String, Reminder> incoming = parse(items);
        long now = System.currentTimeMillis();
        // A refresh may retain an already queued due reminder but must not reinsert one that already fired.
        incoming.values().removeIf(item -> item.at <= now && !item.same(previous.get(item.id)));
        persist(incoming);
        arm(incoming);
        return enabled() ? incoming.size() : 0;
    }

    void restore() {
        arm(read());
    }

    void deliver() {
        Map<String, Reminder> pending = read();
        if (!enabled()) {
            arm(pending);
            return;
        }
        Map<String, Reminder> due = new LinkedHashMap<>();
        long now = System.currentTimeMillis();
        for (Reminder item : pending.values()) {
            if (item.at <= now) due.put(item.id, item);
        }
        if (!due.isEmpty()) {
            due.keySet().forEach(pending::remove);
            try {
                persist(pending);
            } catch (IOException | JSONException exception) {
                schedule(now + 60000);
                return;
            }
        }
        arm(pending);
        for (Reminder item : due.values()) {
            try {
                show(item);
            } catch (SecurityException ignored) {
                // Notification permission may be revoked between checking and delivery.
                return;
            }
        }
    }

    private Map<String, Reminder> read() {
        try {
            return parse(new JSONArray(storage.getString(PENDING, "[]")));
        } catch (JSONException exception) {
            return new LinkedHashMap<>();
        }
    }

    private static Map<String, Reminder> parse(JSONArray items) throws JSONException {
        Map<String, Reminder> reminders = new LinkedHashMap<>();
        for (int i = 0; i < items.length(); i++) {
            JSONObject row = items.getJSONObject(i);
            String id = MainActivity.requireString(row, "id");
            String title = MainActivity.requireString(row, "title");
            Object value = row.get("at");
            if (!(value instanceof Number) || id.isEmpty()) throw new JSONException("Invalid reminder");
            long at = ((Number) value).longValue();
            if (at <= 0 || at > 8640000000000000L || ((Number) value).doubleValue() != at) {
                throw new JSONException("Invalid reminder timestamp");
            }
            reminders.put(id, new Reminder(id, title, at));
        }
        return reminders;
    }

    private void persist(Map<String, Reminder> reminders) throws JSONException, IOException {
        JSONArray items = new JSONArray();
        for (Reminder item : reminders.values()) {
            items.put(new JSONObject().put("id", item.id).put("title", item.title).put("at", item.at));
        }
        if (!storage.edit().putString(PENDING, items.toString()).commit()) throw new IOException("Unable to persist schedule");
    }

    private void arm(Map<String, Reminder> reminders) {
        if (reminders.isEmpty() || !enabled()) {
            PendingIntent alarm = alarm(PendingIntent.FLAG_NO_CREATE);
            if (alarm != null) {
                alarms.cancel(alarm);
                alarm.cancel();
            }
            return;
        }
        long next = Long.MAX_VALUE;
        for (Reminder item : reminders.values()) next = Math.min(next, item.at);
        schedule(next);
    }

    private void schedule(long when) {
        alarms.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, when, alarm(0));
    }

    private PendingIntent alarm(int flags) {
        Intent intent = new Intent(context, ReminderReceiver.class).setAction(ALARM_ACTION);
        return PendingIntent.getBroadcast(context, 0, intent, flags | PendingIntent.FLAG_IMMUTABLE);
    }

    private void show(Reminder item) {
        Intent intent = new Intent(context, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP
                | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent open = PendingIntent.getActivity(context, 0, intent, PendingIntent.FLAG_IMMUTABLE);
        Notification notification = new Notification.Builder(context, CHANNEL)
                .setSmallIcon(R.drawable.ic_reminder)
                .setContentTitle(item.title)
                .setContentText(context.getText(R.string.reminders))
                .setWhen(item.at)
                .setAutoCancel(true)
                .setVisibility(Notification.VISIBILITY_PRIVATE)
                .setContentIntent(open)
                .build();
        notifications.notify(item.id, NOTICE_ID, notification);
    }

    private static final class Reminder {
        final String id;
        final String title;
        final long at;

        Reminder(String id, String title, long at) {
            this.id = id;
            this.title = title;
            this.at = at;
        }

        boolean same(Reminder other) {
            return other != null && at == other.at;
        }
    }
}
