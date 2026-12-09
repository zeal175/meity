# Android release signing

1. Generate a keystore locally (do not commit it):

```bash
keytool -genkeypair -v -keystore athletevision-release.jks -alias athletevision -keyalg RSA -keysize 2048 -validity 10000
```

2. Copy `keystore.properties.example` to `keystore.properties` and fill in the paths/passwords.

3. `keystore.properties` and `*.jks` / `*.keystore` are gitignored.
