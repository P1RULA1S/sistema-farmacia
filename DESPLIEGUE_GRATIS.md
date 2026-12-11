# Despliegue gratuito, seguro y 24/7 en la nube (sin encender tu PC)

Esta configuración te permite publicar el **Sistema de Farmacia MSP** en Internet con **HTTPS automático**, accesible desde cualquier computadora o celular del centro de salud **sin depender de tu PC** y **sin costo (plan gratuito sin tarjeta de crédito)** usando **Neon (PostgreSQL)** + **Render (servidor web Node + React)**.

---

## Paso 1: Crear la base de datos gratuita (Neon.tech, 2 minutos)
1. Entra a [https://neon.tech](https://neon.tech) y regístrate gratis (puedes entrar con GitHub o Google, no pide tarjeta).
2. Crea un proyecto nuevo llamado `farmacia-msp`.
3. En la pantalla principal verás el cuadro **Connection string** (elige la opción **Pooled connection**).
4. Copia esa cadena completa (empieza por `postgresql://...` y termina con `?sslmode=require`).

---

## Paso 2: Subir el proyecto a un repositorio privado de GitHub (2 minutos)
1. En [https://github.com/new](https://github.com/new) crea un repositorio **Private** llamado `sistema-farmacia-msp`.
2. En PowerShell, dentro de `D:\IA_LOCAL\Workspace_Remoto\sistema-farmacia-msp`, ejecuta:
   ```powershell
   git init
   git add .
   git commit -m "Sistema de Farmacia MSP listo para produccion"
   git branch -M main
   git remote add origin https://github.com/TU_USUARIO/sistema-farmacia-msp.git
   git push -u origin main
   ```
   *(El archivo `.gitignore` ya evita subir `.env` y la base local `dev.db`)*.

---

## Paso 3: Publicar gratis en Render.com (2 minutos)
1. Entra a [https://render.com](https://render.com) e inicia sesión con GitHub (no pide tarjeta para servicios web gratuitos).
2. Haz clic en **New +** → **Blueprint** (o **Web Service** si prefieres configurarlo manualmente).
   - **Si usas Blueprint:** selecciona tu repositorio `sistema-farmacia-msp`; Render leerá automáticamente [render.yaml](render.yaml). Cuando te pida la variable `DATABASE_URL`, pega la cadena de **Neon** del Paso 1 y haz clic en **Apply**.
   - **Si usas Web Service manual:**
     - **Runtime:** `Node`
     - **Plan:** `Free`
     - **Build Command:** `npm install && npm run build:cloud`
     - **Start Command:** `npm start`
     - **Health Check Path:** `/api/health`
     - **Variables de entorno:**
       - `NODE_ENV` = `production`
       - `JWT_SECRET` = *(escribe una clave secreta larga de al menos 32 caracteres)*
       - `DATABASE_URL` = *(pega la cadena `postgresql://...` de Neon)*
3. Espera ~2-3 minutos a que termine el primer despliegue. Render te entregará una URL pública con candado HTTPS, por ejemplo:
   `https://sistema-farmacia-msp.onrender.com`

---

## Recomendaciones de seguridad y uso en el Centro de Salud
- **Cambiar contraseñas antes de usar con datos reales:** entra con `admin` (`Msp2026!`), ve a **Usuarios y roles** y asigna contraseñas propias (mínimo 10 caracteres) a cada cuenta (`admin`, `jefe`, `medico`, `ventanilla`, `bodega`), o crea usuarios individuales para cada profesional.
- **Suspensión automática del plan gratuito:** en Render Free, si nadie usa la aplicación durante 15 minutos seguidos, el servidor entra en reposo y tarda ~30–45 segundos en despertar en la primera visita; después responde al instante.
- **Datos persistentes:** todos los medicamentos, lotes, recetas e ingresos quedan guardados de forma segura y cifrada (SSL) en PostgreSQL de Neon, aunque Render reinicie o actualice el servidor.
