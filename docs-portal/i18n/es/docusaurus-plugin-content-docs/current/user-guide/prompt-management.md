---
title: Gestionar prompts
sidebar_position: 1
---

# Gestionar prompts

La página principal de PromptVault muestra la lista de tus prompts y skills junto a un panel de lectura: revisa los títulos a la izquierda, selecciona uno y léelo completo a la derecha, sin abrir ningún cuadro de diálogo.

## Orientarse en PromptVault {#finding-your-way-around}

Todas las páginas de la aplicación con la sesión iniciada muestran la misma barra superior, así que la navegación siempre está en el mismo sitio.

- **Vistas.** **Biblioteca**, **Favoritos**, **Compartidos conmigo** y **Skills** están juntos en la barra. Cada vista tiene su propia dirección (`/favorites`, `/shared` y `/skills`; la biblioteca es la página de inicio), así que puedes guardarla como marcador, abrirla en una pestaña nueva o recargar la página sin perder tu sitio. La biblioteca muestra prompts y skills juntos; las otras tres vistas muestran una parte de ella.
- **Nuevo.** El botón azul abre un menú para crear un prompt o importar un [skill](./skills.md).
- **Ajustes.** Este menú contiene **Organizar** ([**Categorías**](./categories.md) y [**Etiquetas**](./tags.md)), [**Importar/Exportar**](./import-export.md), [**Copias de seguridad**](./backups.md), **Perfil**, **Administración** (solo administradores) y **Documentación**.
- **Cuenta.** Este menú contiene la elección de idioma, **Perfil** y **Cerrar sesión**. Si la autenticación está desactivada, **Compartidos conmigo**, **Perfil** y **Cerrar sesión** no aparecen y el menú solo ofrece el idioma.
- **Pantallas pequeñas.** El botón **Menú** abre un cajón con los mismos elementos. Los controles de búsqueda y filtrado pasan a un panel **Filtros** en la parte superior de la lista. Entre 1024 y 1279 píxeles de ancho se colocan en una barra de herramientas sobre la lista.

## Leer un prompt {#reading-a-prompt}

Cada fila muestra el título, una estrella si es favorito, la fecha del último cambio, la categoría y hasta tres etiquetas. Selecciona una fila para abrir el prompt en el panel de lectura, con su texto completo, categoría, etiquetas, versión, última modificación y propietario.

- **Copiar** copia el prompt. Si contiene [marcadores de posición](./placeholders.md), rellénalos antes, encima del texto.
- **Sin formato** y **Con formato**, encima del texto, alternan entre el texto tal como está escrito y su formato Markdown: títulos, listas, bloques de código y tablas. Sin formato es el modo predeterminado, y el navegador recuerda tu elección. Los marcadores de posición siguen resaltados en ambos modos, y **Copiar** siempre copia el texto sin formato.
- El menú **…** reúne **Editar**, la copia con etiqueta de versión, **Historial**, **Compartir** y **Mover a la papelera**. Solo ves las acciones que tu acceso permite.
- La casilla de una fila la selecciona para las acciones en bloque. No cambia lo que muestra el panel.

Los skills aparecen en la misma lista con la marca **Skill**. Al seleccionar un [skill](./skills.md), se abre en el panel de lectura, como un prompt, con **Copiar SKILL.md** como acción principal.

## Enlazar un prompt {#linking-to-a-prompt}

Cada prompt tiene su propia dirección, por ejemplo `/prompts/42`. Guárdala como marcador, recárgala o envíala a alguien con acceso; los botones **Atrás** y **Adelante** del navegador recorren los prompts abiertos. Un prompt abierto desde **Favoritos** o **Compartidos conmigo** conserva esa vista en su dirección. Los skills también tienen dirección, por ejemplo `/skills/12` en la vista **Skills**.

Si abres la dirección de un prompt eliminado o al que no tienes acceso, el panel indica que el prompt no está disponible. Si no has iniciado sesión, primero se te pide que lo hagas y después vuelves al prompt.

## Con el teclado {#using-the-keyboard}

| Tecla | En la lista o en el panel de lectura |
| --- | --- |
| **↑** / **↓** | Fila anterior o siguiente; el panel la sigue |
| **Inicio** / **Fin** | Primera o última fila cargada |
| **Intro** | Pasar al panel |
| **Esc** | Volver del panel a la fila seleccionada |
| Letras | Saltar al siguiente título que empiece así |

## En el teléfono {#on-a-phone}

Por debajo de 1024 píxeles de ancho, la lista ocupa la pantalla y un prompt se abre a pantalla completa, con **Copiar** abajo. El control para volver de arriba, o el botón Atrás del navegador, regresa a la lista donde la dejaste. Desliza una fila a la izquierda para moverla a la papelera (tras confirmar) o a la derecha para editarla.

## Crear un prompt {#creating-a-prompt}

Para crear un prompt, escribe un título y su contenido. La categoría, las etiquetas y la nota de cambios son opcionales. El primer guardado crea la versión #1 en el [historial de versiones](./versioning.md).

## Editar un prompt {#editing-a-prompt}

Cada edición guarda la siguiente versión numerada automáticamente. Usa **¿Qué cambiaste? (opcional)** para añadir una nota al historial.

## Eliminar un prompt {#deleting-a-prompt}

Mover un prompt o un skill a la papelera lo oculta de las vistas activas y conserva su historial, archivos y permisos de uso compartido. Usa **Deshacer** después de moverlo o abre **Configuración → Papelera** para restaurarlo.

Los elementos pueden eliminarse automáticamente después de 30 días. **Eliminar definitivamente** borra el elemento, sus versiones, archivos y permisos en cuanto confirmas. Los propietarios pueden gestionar sus elementos, los administradores pueden gestionarlos todos y, si la autenticación está desactivada, cualquier usuario puede gestionar la papelera.

## Marcar como favorito {#favoriting}

Usa la estrella del panel de lectura para marcar un prompt como favorito; los favoritos muestran una estrella en la lista. Abre **Favoritos** en la barra superior para ver solo los prompts que más usas. Solo el propietario del prompt puede alternar su estado de favorito — marcar como favorito es un indicador personal, no compartido. El propietario de un skill usa la misma estrella en el panel de lectura.

## Filtrar y explorar {#filtering-and-browsing}

En cualquier vista, la lista puede filtrarse por [categoría](./categories.md), por [etiqueta](./tags.md) o por una consulta de [búsqueda](./search.md), y los resultados se paginan — consulta [Paginación](./pagination.md) para saber cómo funciona "Cargar más" en bibliotecas grandes. Filtrar no cierra el prompt que estás leyendo.
