# Panel Web de Licencias — Global External

Panel administrativo y API en tiempo real para **Global External** (Developer: David).

## Seguridad incluida

- **CSP estricta** (`script-src 'self'`, `frame-ancestors 'none'`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`).
- **Anti-XSS**: renderizado seguro por DOM (`textContent`, sin `innerHTML` con datos de usuario).
- **Anti fuerza bruta y Rate Limiting**: bloqueo de 15 minutos tras 5 intentos fallidos de login admin y límite de peticiones por IP en `/api/license/check`.
- **Sesiones seguras**: cookies `HttpOnly; SameSite=Strict` con expiración de 12 horas y comparación `timingSafeEqual`.
- **Firma opcional de app (`APP_API_SECRET`)**: si se define, exige firma HMAC-SHA256 con ventana de tiempo en `/api/license/check`.

## Ejecutar localmente

```bash
cd web_panel
ADMIN_PASSWORD=tu_clave_segura node server.js
```

Abre `http://localhost:3000` (clave por defecto local si no defines `ADMIN_PASSWORD`: `GE_David_#2026!`).
