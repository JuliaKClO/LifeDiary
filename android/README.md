# Android

Минимальная версия Android 8 (API 26). Для работы дневника нужен обновлённый Android System WebView с ES-модулями, IndexedDB, WebCrypto и `crypto.randomUUID()`.

Из корня проекта в Windows PowerShell с JDK 17, платформой Android SDK `android-37.0` и Build Tools `37.0.0` выполните:

```powershell
./scripts/build-android.ps1 -SdkRoot <путь-к-Android-SDK> -JavaHome <путь-к-JDK>
```

Сборщик также читает `ANDROID_SDK_ROOT` (или `ANDROID_HOME`) и `JAVA_HOME`. Результат — `build/android/LifeDiary.apk`. Сборщик проверяет подпись, выравнивание и комплект файлов `assets/web/`. Пакет приложения — `ru.lifediary.personal`. Сборка для разработки подписывается отдельным ключом. Для обновлений поверх установленной версии сохраните `local/android-dev.jks` и `local/android-dev.pass`.

WebView загружает встроенные файлы с `https://diary.local/index.html`. Нативный порт передаётся только основному документу на этом origin. Токен Яндекс Диска и данные восстановления хранятся в зашифрованном виде с ключом Android Keystore.

Разрешение на уведомления в Android 13 и новее запрашивается из настроек задачи. Ближайшее напоминание регистрируется в AlarmManager и восстанавливается после запуска приложения, обновления и первой разблокировки после перезагрузки. Сроки приблизительные. Android может задерживать доставку в режиме экономии энергии. После принудительной остановки снова откройте приложение, чтобы восстановить напоминания. [Документация AlarmManager](https://developer.android.com/develop/background-work/services/alarms)
