---
title: Autenticación de dos factores
sidebar_position: 5
---

# Autenticación de dos factores

La autenticación de dos factores (2FA) añade una comprobación más al iniciar sesión. Tras tu contraseña, PromptVault pide un código de 6 dígitos de una app de autenticación, o uno de tus códigos de recuperación. La 2FA es opcional para la mayoría de usuarios. Los administradores pueden exigirla para roles concretos.

## Activar la 2FA {#enabling-2fa}

1. Abre tu perfil (desde el menú **Cuenta**, o en **Ajustes**, luego **Perfil**) y busca la tarjeta **Autenticación de dos factores**. Selecciona **Configurar la autenticación de dos factores**.
2. Escanea el código QR con una app de autenticación como Google Authenticator, Authy o 1Password. Si no puedes escanearlo, despliega **¿No puedes escanear el código?** y escribe a mano la **clave de configuración** en la app.
3. Introduce el código de 6 dígitos que muestra tu app y selecciona **Verificar y activar**.
4. Guarda tus códigos de recuperación. PromptVault los muestra solo una vez: 10 códigos. Cópialos o descárgalos como archivo de texto y guárdalos en un lugar seguro.

La 2FA no se activa hasta que completes el paso 3. Si vuelves a empezar la configuración antes de confirmarla, la nueva clave de configuración sustituye a la anterior.

## Iniciar sesión con 2FA {#signing-in-with-2fa}

1. Introduce tu contraseña como de costumbre.
2. En la pantalla **Autenticación de dos factores**, introduce el código de 6 dígitos de tu app y selecciona **Verificar**.

El paso de inicio de sesión caduca a los 2 minutos. Si caduca, vuelve a empezar desde el paso de la contraseña.

Los códigos de la app cambian cada 30 segundos. Un código también funciona un intervalo antes o después de la hora actual, así que un reloj de teléfono ligeramente desajustado sigue sirviendo.

## Iniciar sesión con un código de recuperación {#signing-in-with-a-recovery-code}

En la misma pantalla, introduce un código de recuperación en lugar del código de la app. Los códigos de recuperación tienen el formato `xxxx-xxxx`. Cada código funciona una sola vez. Después de usarlo, deja de funcionar para siempre.

Usa un código de recuperación para volver a entrar si pierdes el teléfono. Después, regenera tus códigos.

## Regenerar los códigos de recuperación {#regenerating-recovery-codes}

Desde tu perfil, selecciona **Regenerar códigos de recuperación**. Introduce tu contraseña actual y un código actual de la app o un código de recuperación. PromptVault crea 10 códigos nuevos. Todos los anteriores dejan de funcionar de inmediato.

## Desactivar la 2FA {#disabling-2fa}

Desde tu perfil, selecciona **Desactivar la autenticación de dos factores**. Introduce tu contraseña actual y un código actual de la app o un código de recuperación. Al desactivarla se eliminan tu configuración de 2FA y todos los códigos de recuperación restantes. A partir de entonces, inicias sesión solo con tu contraseña.

## Exigir 2FA para un rol {#requiring-2fa-for-a-role}

En la sección **Política de autenticación de dos factores** de la administración (**Ajustes**, luego **Administración**), elige qué roles (lector, editor, administrador) deben usar 2FA. Un cambio se aplica en el siguiente inicio de sesión de cada usuario. No cierra las sesiones existentes.

- Un usuario de un rol obligatorio que no ha configurado 2FA pasa a un paso de configuración justo después de iniciar sesión. No puede usar el resto de la aplicación hasta completar la configuración.
- Un usuario de un rol obligatorio que ya tiene 2FA inicia sesión con el paso de código habitual.
- Quitar un requisito no elimina la configuración de 2FA existente de nadie.

## Si pierdes la app y los códigos de recuperación {#if-you-lose-your-authenticator-and-recovery-codes}

Si pierdes el autenticador y todos los códigos de recuperación, ponte en contacto con un administrador de PromptVault. En la página **Usuarios**, los administradores pueden seleccionar **Restablecer la autenticación de dos factores** para otra cuenta. Verifica primero la identidad de la persona titular, por ejemplo, en persona o llamando a un número que ya conste en el registro. Sigue el procedimiento de tu organización. Trata los datos de contacto de la solicitud como no verificados y mantén en privado las contraseñas y los códigos.

Confirma el nombre de usuario e introduce tu propia contraseña actual y, si usas 2FA, un código actual del autenticador o un código de recuperación. PromptVault limita los intentos y registra el administrador, la cuenta afectada y la acción. El restablecimiento elimina el autenticador, la configuración pendiente, los códigos de recuperación y las verificaciones de inicio de sesión pendientes. También cierra todas las sesiones e invalida los tokens de acceso existentes.

Si está configurada la recuperación por SMTP, PromptVault intenta enviar un aviso a la dirección verificada de la cuenta. Si no puede enviarlo, avisa a la persona titular por un canal de confianza ya establecido.

La contraseña y la política del rol siguen vigentes. Si la 2FA es opcional, la persona puede iniciar sesión con su contraseña y configurar la 2FA más adelante. Si es obligatoria, debe confirmar un nuevo factor la próxima vez que inicie sesión, después de cualquier cambio de contraseña temporal obligatorio, antes de acceder a la aplicación.

El operador del servidor puede recuperar la cuenta del único administrador ejecutando `python -m scripts.recover_account reset-2fa USERNAME` en el servidor con la configuración del despliegue. El comando requiere acceso al servidor y registra el UID del proceso y la cuenta afectada. Funciona sin sesión web ni SMTP.

## Notas de seguridad {#security-notes}

- Tu configuración de 2FA se guarda cifrada. Los códigos de recuperación se guardan de forma que no se pueden leer de nuevo, por lo que no pueden volver a mostrarse.
- Los códigos incorrectos cuentan para el mismo bloqueo que las contraseñas incorrectas. Demasiados intentos fallidos bloquean la cuenta durante un breve periodo.
- El registro de auditoría recoge la activación o desactivación de 2FA, la regeneración de códigos de recuperación y los cambios en el requisito de un rol.
- PromptVault limita la frecuencia con la que se pueden intentar la configuración, la verificación, la desactivación y la regeneración. Si ves un mensaje sobre demasiados intentos, espera un minuto e inténtalo de nuevo.
- El operador del servidor debe definir `TOTP_ENCRYPTION_KEY`. Consulta [Configuración](../configuration/index.md).
