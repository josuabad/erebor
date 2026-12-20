"""Creates .env from .env.example with random secrets. Never overwrites an existing .env."""

import secrets
import sys
from pathlib import Path

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8")

root = Path(__file__).resolve().parent.parent
target = root / ".env"
if target.exists():
    sys.exit(".env ya existe: no se sobrescribe. Bórralo primero si quieres regenerarlo.")

generated = {
    "POSTGRES_PASSWORD": secrets.token_urlsafe(24),
    "AUTH_DB_PASSWORD": secrets.token_urlsafe(24),
    "PORTFOLIO_DB_PASSWORD": secrets.token_urlsafe(24),
    "JWT_SECRET": secrets.token_urlsafe(48),
    "INTERNAL_API_KEY": secrets.token_urlsafe(32),
    "ADMIN_PASSWORD": secrets.token_urlsafe(12),
}
lines = []
for line in (root / ".env.example").read_text(encoding="utf-8").splitlines():
    key = line.split("=", 1)[0]
    lines.append(f"{key}={generated[key]}" if key in generated and not line.startswith("#") else line)
target.write_text("\n".join(lines) + "\n", encoding="utf-8")
print(f".env creado. Usuario: admin  ·  Contraseña inicial: {generated['ADMIN_PASSWORD']}")
print("Cámbiala desde Ajustes tras el primer inicio de sesión.")
