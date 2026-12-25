<p align="center">
  <img src="imgs/banner.svg" alt="EREBOR: el registro de tu tesoro" width="100%">
</p>

<p align="center">
  <img src="https://img.shields.io/badge/React-19-c99a3b?style=flat-square&labelColor=1c1a16" alt="React 19">
  <img src="https://img.shields.io/badge/FastAPI-Python%203.14-c99a3b?style=flat-square&labelColor=1c1a16" alt="FastAPI con Python 3.14">
  <img src="https://img.shields.io/badge/PostgreSQL-18-c99a3b?style=flat-square&labelColor=1c1a16" alt="PostgreSQL 18">
  <img src="https://img.shields.io/badge/Docker-Compose-c99a3b?style=flat-square&labelColor=1c1a16" alt="Docker Compose">
  <a href="LICENSE"><img src="https://img.shields.io/badge/licencia-MIT-c99a3b?style=flat-square&labelColor=1c1a16" alt="Licencia MIT"></a>
</p>

<p align="center">
  <a href="#puesta-en-marcha">Puesta en marcha</a> ·
  <a href="#qué-se-registra">Qué se registra</a> ·
  <a href="#cómo-calcula-la-fiscalidad">Fiscalidad</a> ·
  <a href="#gestión-de-copias-de-seguridad">Copias de seguridad</a> ·
  <a href="#arquitectura">Arquitectura</a> ·
  <a href="#desarrollo">Desarrollo</a>
</p>

EREBOR registra compras, ventas y dividendos de **acciones y ETFs** y prepara los datos para la declaración de la renta en
España (IRPF). Se instala en un ordenador de casa y cada miembro de la familia entra con su cuenta y ve solo su cartera.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="imgs/inicio-dark.png">
  <img src="imgs/inicio-light.png" alt="Página de Inicio: dinero invertido y ganado, reparto de la cartera y gráficos por trimestre">
</picture>

## Qué hace

- **Inicio:** lo invertido y lo ganado, en total y por trimestre, y el reparto de la cartera.
- **Cartera:** filtros por tipo y por activo; todas las métricas se recalculan para lo que elijas.
- **Fiscalidad:** informe por ejercicio con dividendos, retenciones, deducción por doble imposición, ganancias y pérdidas por
  **FIFO** con la **regla de los dos meses**, estimación de la base del ahorro y aviso del Modelo 720.
- **Operaciones:** compras, ventas y dividendos, con ISIN validado y el número de orden del bróker. En las ventas eliges qué
  compras vendes y ves al momento la comisión y el rendimiento.
- **Excel:** exporta todo o importa muchas operaciones de una vez.
- **Modo claro y oscuro:** se elige en Ajustes, o sigue el del dispositivo.
- **Privado:** tus datos no salen de tu casa. No se conecta a internet ni consulta cotizaciones.

| Cartera, filtrada por un activo | Fiscalidad |
|:---:|:---:|
| <img src="imgs/cartera.png" alt="Cartera filtrada por GOOGL"> | <img src="imgs/fiscalidad.png" alt="Informe fiscal de un ejercicio"> |

<sub>Las capturas usan datos inventados.</sub>

## Puesta en marcha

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

### Uso diario

| Para | Ejecuta |
|------|---------|
| Arrancar | `docker compose up -d` |
| Parar | `docker compose stop` |
| Actualizar tras cambiar el código | `docker compose up -d --build` |

> [!WARNING]
> No uses `docker compose down -v`: la opción `-v` borra la base de datos.

### Acceso desde otros dispositivos de casa

- Averigua la IP local del portátil (`ip addr` en Linux, `ipconfig` en Windows), por ejemplo `192.168.1.40`.
- Desde el móvil u otro ordenador en la misma wifi: `http://192.168.1.40:8080`.
- Si no carga, abre el puerto 8080 en el cortafuegos del portátil (en Linux con ufw: `sudo ufw allow 8080/tcp`).
- Conviene reservar esa IP para el portátil en el router (DHCP estático) para que no cambie.
- Los contenedores tienen `restart: unless-stopped`: vuelven solos tras reiniciar el portátil si Docker arranca con el sistema.

> [!IMPORTANT]
> EREBOR está pensado para la red de casa, por HTTP. No lo expongas a internet sin ponerlo detrás de HTTPS
> (y entonces pon `COOKIE_SECURE=true` en `.env`).

## Qué se registra

| Operación | Campos |
|-----------|--------|
| Compra de acción | Fecha, ticker symbol, nombre, títulos, precio (USD), cambio USD-EUR, importe de la operación (€), importe total con comisiones (€), número de orden |
| Compra de ETF | Fecha, títulos, valor (nombre), ISIN (12 caracteres, con dígito de control), ticker symbol, mercado, precio (€), importe de la operación (€), importe total (€), número de orden. La comisión se calcula: total − operación |
| Venta | Activo, compras que vendes, fecha, capital de venta (€), precio de venta (USD; € si es un ETF), ingreso en cuenta (€), cambio USD-EUR (solo acciones), número de orden (opcional). La comisión y el rendimiento se calculan |
| Dividendo | Fecha, activo, títulos, bruto (€), retención en origen (€), retención en España (€), neto (€) |

En una venta marcas las **compras que vendes**, enteras y de la más antigua a la más reciente (FIFO): no hay ventas parciales.
EREBOR calcula:

- **Comisión** = capital de venta − ingreso en cuenta.
- **Rendimiento (€)** = ingreso en cuenta − total de las compras vendidas.
- **Rendimiento (%)** = ingreso en cuenta × 100 ÷ total de las compras vendidas − 100.

En compras y dividendos, si dejas vacíos el importe de la operación, el total o el neto, EREBOR los calcula (títulos × precio ×
cambio, sin comisiones, bruto − retenciones). En las ventas, todos los importes son obligatorios.
Acepta números con coma o punto decimal (`1.234,56` o `1234.56`).

El **cambio USD-EUR** son euros por un dólar (≈ 0,92). Si tu bróker muestra EUR/USD (≈ 1,09), el formulario ofrece invertirlo.
Para acciones que cotizan en euros, usa 1. Los ETFs se registran siempre en euros, sin cambio.

### Excel

Exportar descarga un `.xlsx` con las hojas Compras, Ventas, Dividendos y Activos; vacío sirve de plantilla. Al importar:

- Solo se añaden operaciones: no se cambia ni se borra ninguna. Corregir una fila exportada e importarla crea otra operación.
- Las que ya están registradas (mismos datos) se saltan. Si les faltaba el número de orden y el Excel lo trae, se completa.
- Las compras nuevas necesitan nombre y número de orden. Las que ya estaban registradas sin ellos se saltan igualmente.
- Si hay algún error, no se guarda nada; EREBOR indica la hoja, la fila y la columna.
- El importe, el total, el neto y las retenciones pueden ir vacíos: se calculan.
- Se aceptan ventas de parte de una compra, para poder recuperar exportaciones antiguas.
- El cambio USD-EUR se deja vacío en los ETFs, cuyo precio va en euros. También se reconocen los títulos de columna Ticker, Valor,
  Importe operación e Importe total.
- La hoja Activos (país y convenio) solo se usa para activos que aún no tienes.

## Cómo calcula la fiscalidad

- **FIFO** (art. 37.2 LIRPF): en cada venta salen primero los títulos más antiguos del mismo valor.
- **Valor de adquisición** = importe total con comisiones; **valor de transmisión** = importe neto recibido.
- **Regla de los dos meses** (art. 33.5.f): la pérdida no se computa si hay recompra de valores homogéneos dos meses antes o
  después; se integra cuando se venden esos títulos. Una recompra en enero o febrero también aplaza una pérdida del año
  anterior: el informe de un año con ventas en noviembre o diciembre no es definitivo hasta que pasan esos dos meses.
- **Compensación** (art. 49): las pérdidas compensan hasta el 25 % de los dividendos; el resto se arrastra 4 años.
- **Escala del ahorro** por ejercicio (19 % … 30 % desde 2025).
- **Doble imposición internacional** (art. 80): lo retenido en origen hasta el límite del convenio de cada país (configurable por
  activo; 15 % para EE. UU.) y nunca más que la cuota española por esas rentas.

> [!NOTE]
> Es una **estimación orientativa** con los datos de EREBOR: no incluye otros rendimientos ni pérdidas de años anteriores.
> Contrasta siempre con los datos fiscales de la Agencia Tributaria. Los números de casilla son orientativos.

## Gestión de Copias de Seguridad

EREBOR guarda en la carpeta `backups` copias completas, con los usuarios y las operaciones de toda la familia. Se hacen solas, y cada
una es un único archivo `.tar`. Antes de darla por buena, la restaura en una base de datos temporal y comprueba que es igual a la real.

- [Hacer una copia ahora](#hacer-una-copia-ahora)
- [Llevar las copias a OneDrive](#llevar-las-copias-a-onedrive)
- [Restaurar una copia](#restaurar-una-copia)
- [Restaurar en un ordenador nuevo](#restaurar-en-un-ordenador-nuevo)
- [Tipos de copia y cuánto se conservan](#tipos-de-copia-y-cuánto-se-conservan)
- [Avisos](#avisos)

### Hacer una copia ahora

Conviene, por ejemplo, antes de actualizar EREBOR. **Desde la app** (cualquier usuario):

1. Entra en **Ajustes** y baja hasta **Copias de seguridad**.
2. Pulsa **Crear Copia Ahora**. Se admite una por minuto.
3. Espera a que la fecha de «Última copia comprobada» cambie.

**Desde la terminal**, en la carpeta de EREBOR:

```sh
docker compose exec backup sh /app/backup.sh now
```

### Llevar las copias a OneDrive

Si pierdes el portátil, solo podrás recuperar lo que tengas fuera de él. Hazlo al menos cada dos semanas si registras operaciones:

1. Abre la carpeta `backups` de EREBOR en el explorador de archivos.
2. **Copia** (Ctrl + C) estos elementos:
   - el `.tar` más reciente: el nombre lleva la fecha y la hora UTC, `erebor-AAAAMMDDTHHMMSSZ-tipo.tar`;
   - el `.tar` mensual de este mes, `erebor-…-mensual.tar`, si aún no lo tienes allí;
   - la carpeta `excel/AAAA-MM` de este mes, si aún no la tienes allí.
3. **Pégalos** (Ctrl + V) en una carpeta privada de OneDrive.
4. Un administrador pulsa **Ya la he copiado** en el aviso o en **Ajustes → Copias de seguridad**.

> [!IMPORTANT]
> Cópialos, no los muevas: si falta la copia mensual, EREBOR la vuelve a hacer con los datos de hoy. No les cambies el nombre.
> Contienen los datos de toda la familia: no compartas esa carpeta.

### Restaurar una copia

Restaurar sustituye los datos de **todos** los usuarios, también sus cuentas y contraseñas. La copia se comprueba primero: si está
dañada, no se cambia nada. Antes de sustituirlos, se guarda una copia de los datos actuales (`antes-de-restaurar`).

**Desde la app** (solo administradores):

1. Si la copia está en OneDrive, ponla en la carpeta `backups`, sin descomprimirla ni cambiarle el nombre.
2. Entra en **Ajustes → Copias de seguridad → Restaurar una copia**. Aparece en la lista en unos segundos.
3. Pulsa **Restaurar…** en la que quieras, lee el aviso y escribe tu contraseña.
4. Espera a que termine; la app deja de responder unos segundos. Si tu cuenta no estaba en la copia o ha cambiado, tendrás que volver
   a entrar con la contraseña de entonces.

**Desde la terminal**, en la carpeta de EREBOR y con la app en marcha:

1. Mira la lista de copias:

   ```sh
   docker compose exec backup sh /app/restore.sh
   ```

2. Restaura una:

   ```sh
   docker compose exec backup sh /app/restore.sh erebor-20261224T101500Z-cambio.tar
   ```

Los servicios se reinician solos al terminar. Las parejas de archivos `.dump` de versiones anteriores también sirven: necesitas los dos
archivos y, en la terminal, escribes su fecha y hora (`AAAAMMDD-HHMMSS`) en vez del nombre.

### Restaurar en un ordenador nuevo

1. Instala EREBOR como en [Puesta en marcha](#puesta-en-marcha). El `.env` nuevo sirve: no hace falta el antiguo.
2. Copia el `.tar` más reciente de OneDrive en la carpeta `backups`.
3. Entra como `admin`, con la contraseña del `.env` nuevo, y restáuralo desde **Ajustes** o desde la terminal.
4. Cada uno vuelve a entrar con su usuario y su contraseña de siempre.
5. Borra de `backups` lo que se creó al instalar, todavía vacío: el `.tar` mensual con 0 operaciones y la carpeta `excel` de este mes. Se
   vuelven a hacer solos con los datos restaurados.

### Tipos de copia y cuánto se conservan

| Copia | Cuándo se hace | Cuánto se conserva |
|-------|----------------|--------------------|
| `cambio` | A los 2 minutos del último cambio (10 como mucho si no paras), al cerrar sesión, o al arrancar si quedó algo sin copiar | 12 meses (`BACKUP_KEEP_CHANGES_DAYS`) |
| `mensual` | El día 1, o la primera vez que arranques ese mes | No se borra |
| `manual` | Cuando la pidas | No se borra |
| `antes-de-restaurar` | Sola, justo antes de restaurar otra | No se borra |

Las copias `cambio` caducan de una en una, y nunca si son de las 10 más recientes o tienen más operaciones que la nueva.

Con la mensual se crea la carpeta `backups/excel/AAAA-MM`, con un Excel por persona para ver las operaciones sin EREBOR. También va
dentro del `.tar`. Nunca se sobrescribe: si quieres rehacerla, borra la carpeta y saldrá con los datos de ese momento.

### Avisos

Aparecen en la parte superior de todas las páginas:

| Aviso | Quién lo ve | Qué hacer |
|-------|-------------|-----------|
| La última copia ha fallado | Todos | Se reintenta cada 5 minutos. Si sigue, mira si queda espacio en el disco y `docker compose logs backup` |
| El servicio de copias no responde | Todos | `docker compose up -d` |
| Hay cambios sin copiar desde hace más de una hora | Todos | Pulsa **Crear Copia Ahora**; si falla, `docker compose logs backup` |
| Cambios de hace más de 14 días sin llevar a OneDrive | Administradores | [Llévalos](#llevar-las-copias-a-onedrive) y pulsa **Ya la he copiado** |
| No se ha podido generar el Excel mensual | Administradores | Se reintenta cada 5 minutos. Comprueba con `docker compose ps` que `portfolio` está en marcha |

`docker compose ps` también muestra `backup` como `unhealthy` si las copias fallan.

## Arquitectura

```mermaid
flowchart LR
  nav([Navegador]) -->|":8080"| gw["gateway<br/>nginx + React"]
  gw -->|"/api/auth"| auth["auth<br/>FastAPI"]
  gw -->|"/api/portfolio"| pf["portfolio<br/>FastAPI"]
  auth --> db[(PostgreSQL 18)]
  pf --> db
  db --> bk["backup<br/>pg_dump"] --> dir[("./backups")]
  auth <-->|"peticiones y estado"| bk
  pf -->|"Excel mensual"| bk
```

| Servicio    | Qué hace |
|-------------|----------|
| `gateway`   | Sirve la web (React + TypeScript, compilada con Vite) y enruta la API. Es lo único expuesto a la red. |
| `auth`      | Usuarios, contraseñas (Argon2) y sesiones. Emite un JWT en una cookie `HttpOnly` + `SameSite=Strict`. Limita los intentos de inicio de sesión. |
| `portfolio` | Operaciones, motor fiscal (FIFO, regla de 2 meses, IRPF) e informes. Valida el JWT; nunca ve contraseñas. |
| `db`        | PostgreSQL 18. Cada servicio tiene su propia base de datos y su propio rol. |
| `backup`    | Copia ambas bases en `./backups` tras cada cambio, cada mes y cuando se le pide. Comprueba cada copia restaurándola. Atiende lo que se pide en Ajustes: `auth` solo le deja la petición en un volumen compartido, sin acceso a las copias. |

## Desarrollo

```sh
# Pruebas del motor fiscal
cd services/portfolio && pip install pytest && python -m pytest

# Prueba de extremo a extremo contra el stack en marcha (crea y borra un usuario temporal)
python scripts/smoke_test.py http://localhost:8080 admin <contraseña>

# Copias de seguridad: las hace, daña y restaura en un stack propio con datos inventados
python scripts/backup_test.py

# Frontend con recarga en caliente (usa la API del stack de Docker)
cd frontend && npm install && npm run dev
```

Las migraciones de base de datos (Alembic) se aplican solas al arrancar cada servicio.

## Licencia

[MIT](LICENSE)
