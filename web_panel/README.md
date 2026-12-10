# Panel Web de Licencias — Global External

Panel administrativo y API en tiempo real para **Global External** (Developer: David).

## Ejecutar localmente

```bash
cd web_panel
node server.js
```

Abre `http://localhost:3000`.
- Contraseña por defecto: `david1234` (cámbiala definiendo la variable de entorno `ADMIN_PASSWORD`).

## Endpoints usados por la app iOS

- `POST /api/license/check`: validación estricta de licencia + HWID + modelo/versión iOS. Rechaza claves vacías, inexistentes, expiradas, baneadas o vinculadas a otro dispositivo.
- `POST /api/license/heartbeat`: mantiene activa la sesión del usuario y devuelve `activeUsers`.
- `GET /api/stats`: devuelve `activeUsers` y los últimos eventos para la sección **Log** dentro de la app.
