# EREBOR

Registro de compras, ventas y dividendos de **acciones y ETFs**, pensado para la declaración de la renta en España (IRPF).
Cada miembro de la familia tiene su propia cuenta y su propia cartera.

- **Inicio** con lo invertido y lo ganado (en total y por trimestre) y el reparto de la cartera.
- Compras de acciones y de ETFs (con ISIN validado), ventas y dividendos, con el número de orden del bróker.
- **Cartera** con filtros por tipo y por activo: todas las métricas se recalculan para lo que elijas.
- Exportación e importación en **Excel** (Operaciones → Exportar o Importar).
- Posiciones a coste **FIFO**, lotes vivos e historial por activo.
- Informe fiscal por ejercicio: dividendos (bruto, retenciones, deducción por doble imposición), ganancias y pérdidas
  patrimoniales con la **regla de los dos meses**, estimación de la base del ahorro y aviso del Modelo 720.
- Funciona sin conexión a internet: no consulta cotizaciones.

## Arquitectura

```
navegador ──▶ gateway (nginx + React)  :8080
                 ├── /api/auth/*       ──▶ auth       (Python/FastAPI) ──▶ Postgres 18 · base erebor_auth
                 └── /api/portfolio/*  ──▶ portfolio  (Python/FastAPI) ──▶ Postgres 18 · base erebor_portfolio
                                           backup (pg_dump) ──▶ ./backups
```

| Servicio    | Qué hace |
|-------------|----------|
| `gateway`   | Sirve la web (React + TypeScript, compilada con Vite) y enruta la API. Es lo único expuesto a la red. |
| `auth`      | Usuarios, contraseñas (Argon2) y sesiones. Emite un JWT en una cookie `HttpOnly` + `SameSite=Strict`. Limita los intentos de inicio de sesión. |
| `portfolio` | Operaciones, motor fiscal (FIFO, regla de 2 meses, IRPF) e informes. Valida el JWT; nunca ve contraseñas. |
| `db`        | PostgreSQL 18. Cada servicio tiene su propia base de datos y su propio rol. |
| `backup`    | Copia ambas bases en `./backups` cada domingo a las 12:00 y cuando alguien cierra sesión (se conservan 30 días). |

## Puesta en marcha (en el portátil viejo)

1. Instala Docker (Docker Desktop en Windows/macOS, Docker Engine en Linux) y copia o clona esta carpeta.
2. Genera el archivo `.env` con secretos aleatorios:

   ```sh
   python scripts/generate_env.py
   # sin Python instalado:
   docker run --rm -v "$PWD:/w" -w /w python:3.14-alpine python scripts/generate_env.py
   ```

   El script muestra la contraseña inicial del usuario `admin`. Guárdala.
3. Arranca todo:

   ```sh
   docker compose up -d --build
   ```

4. Abre `http://localhost:8080`, entra como `admin` y cambia la contraseña en **Ajustes**.
   Desde ahí crea una cuenta para cada miembro de la familia.

### Acceso desde otros dispositivos de casa

- Averigua la IP local del portátil (`ip addr` en Linux, `ipconfig` en Windows), por ejemplo `192.168.1.40`.
- Desde el móvil u otro ordenador en la misma wifi: `http://192.168.1.40:8080`.
- Si no carga, abre el puerto 8080 en el cortafuegos del portátil (en Linux con ufw: `sudo ufw allow 8080/tcp`).
- Conviene reservar esa IP para el portátil en el router (DHCP estático) para que no cambie.
- Los contenedores tienen `restart: unless-stopped`: vuelven solos tras reiniciar el portátil si Docker arranca con el sistema.

> EREBOR está pensado para la red de casa, por HTTP. No lo expongas a internet sin ponerlo detrás de HTTPS
> (y entonces pon `COOKIE_SECURE=true` en `.env`).

## Copias de seguridad

El servicio `backup` deja un archivo por base de datos en `./backups`:

- cada domingo a las 12:00 (mediodía);
- unos segundos después de que un usuario pulse «Cerrar sesión» (si la sesión caduca sola, no);
- al arrancar, si no hay ninguna copia desde el último domingo a las 12:00 (por ejemplo, porque el portátil estaba apagado).

Las copias de más de 30 días (`BACKUP_KEEP_DAYS`) se borran, pero solo después de hacer una nueva con éxito. Para restaurar:

```sh
docker compose stop auth portfolio
docker compose exec -T db pg_restore -U erebor_admin -d erebor_portfolio --clean --if-exists < backups/erebor_portfolio-AAAAMMDD-HHMMSS.dump
docker compose exec -T db pg_restore -U erebor_admin -d erebor_auth --clean --if-exists < backups/erebor_auth-AAAAMMDD-HHMMSS.dump
docker compose start auth portfolio
```

Copia de vez en cuando la carpeta `backups` fuera del portátil (un USB o la nube).

## Qué se registra

| Operación | Campos |
|-----------|--------|
| Compra de acción | Fecha, ticker, títulos, precio (USD), cambio USD-EUR, importe de la operación (€), importe total con comisiones (€), número de orden (opcional) |
| Compra de ETF | Lo mismo + ISIN (12 caracteres, con dígito de control) |
| Venta | Fecha, activo, títulos, precio (USD), cambio USD-EUR, importe bruto (€), importe neto recibido (€), número de orden (opcional) |
| Dividendo | Fecha, activo, títulos, bruto (€), retención en origen (€), retención en España (€), neto (€) |

Si dejas vacíos el importe de la operación, el total o el neto, EREBOR los calcula (títulos × precio × cambio, sin comisiones,
bruto − retenciones). Acepta números con coma o punto decimal (`1.234,56` o `1234.56`).

El **cambio USD-EUR** son euros por un dólar (≈ 0,92). Si tu bróker muestra EUR/USD (≈ 1,09), el formulario ofrece invertirlo.
Para valores que cotizan en euros, usa 1.

### Excel

Exportar descarga un `.xlsx` con las hojas Compras, Ventas, Dividendos y Activos; vacío sirve de plantilla. Al importar:

- Solo se añaden operaciones: no se cambia ni se borra ninguna. Corregir una fila exportada e importarla crea otra operación.
- Las que ya están registradas (mismos datos) se saltan. Si les faltaba el número de orden y el Excel lo trae, se completa.
- Si hay algún error, no se guarda nada; EREBOR indica la hoja, la fila y la columna.
- El importe, el total, el neto y las retenciones pueden ir vacíos, igual que en los formularios.
- La hoja Activos (país y convenio) solo se usa para activos que aún no tienes.

## Cómo calcula la fiscalidad

- **FIFO** (art. 37.2 LIRPF): en cada venta salen primero los títulos más antiguos del mismo valor.
- **Valor de adquisición** = importe total con comisiones; **valor de transmisión** = importe neto recibido.
- **Regla de los dos meses** (art. 33.5.f): la pérdida no se computa si hay recompra de valores homogéneos dos meses antes o
  después; se integra cuando se venden esos títulos.
- **Compensación** (art. 49): las pérdidas compensan hasta el 25 % de los dividendos; el resto se arrastra 4 años.
- **Escala del ahorro** por ejercicio (19 % … 30 % desde 2025).
- **Doble imposición internacional** (art. 80): lo retenido en origen hasta el límite del convenio de cada país (configurable por
  activo; 15 % para EE. UU.) y nunca más que la cuota española por esas rentas.

Es una **estimación orientativa** con los datos de EREBOR: no incluye otros rendimientos ni pérdidas de años anteriores.
Contrasta siempre con los datos fiscales de la Agencia Tributaria. Los números de casilla son orientativos.

## Desarrollo

```sh
# Pruebas del motor fiscal
cd services/portfolio && pip install pytest && python -m pytest

# Prueba de extremo a extremo contra el stack en marcha (crea y borra un usuario temporal)
python scripts/smoke_test.py http://localhost:8080 admin <contraseña>

# Frontend con recarga en caliente (usa la API del stack de Docker)
cd frontend && npm install && npm run dev
```

Las migraciones de base de datos (Alembic) se aplican solas al arrancar cada servicio.
