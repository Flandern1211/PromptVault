---
title: Skills
sidebar_position: 4
---

# Skills

Ein Skill ist ein Ordner mit Anweisungen und Hilfsdateien, den ein KI-Agent für eine Aufgabe laden kann. Er enthält immer eine Datei `SKILL.md` und kann außerdem Skripte, Referenzen und weitere Dateien enthalten. PromptVault speichert Skills neben deinen Prompts, damit du beides an einem Ort organisieren, durchsuchen, sichern und exportieren kannst.

## Was ein Skill ist {#what-a-skill-is}

Ein Skill wird als `.zip`-Archiv gespeichert. Die Datei `SKILL.md` beginnt mit einem kurzen Kopfbereich (Name und Beschreibung), gefolgt von den Anweisungen. PromptVault folgt dem offenen Agent-Skills-Format.

In der Liste des Tresors zeigt ein Skill ein **Skill**-Kennzeichen und eine kurze Beschreibung statt eines Prompt-Textes. Öffne **Skills** in der oberen Leiste, um nur Skills zu sehen, oder nutze den Filter **Typ** in der Bibliothek, um nur Prompts oder nur Skills anzuzeigen.

## Einen Skill importieren {#importing-a-skill}

1. Wähle **Neu** in der oberen Leiste und dann **Skill importieren**.
2. Wähle eine `.zip`-Datei aus. Die `SKILL.md` kann im Stammverzeichnis des Archivs oder in genau einem Ordner der obersten Ebene liegen.
3. Füge bei Bedarf eine Kategorie und Tags hinzu und wähle **Importieren**.

Der Skill wird in einem Schritt gespeichert: Stimmt etwas mit dem Archiv nicht, wird nichts gespeichert. Funktioniert der Import, öffnet sich der Skill sofort im Lesebereich.

## Formatwarnungen {#format-warnings}

PromptVault akzeptiert Skills auch dann, wenn sie das Format nicht genau einhalten. Du siehst dann einen Hinweis, der jede verletzte Regel auflistet, zum Beispiel einen fehlenden Namen, einen Namen, der nicht aus Kleinbuchstaben mit Bindestrichen besteht, eine Beschreibung mit mehr als 1.024 Zeichen oder eine `SKILL.md` im Stammverzeichnis des Archivs statt in einem Ordner. Die Warnungen bleiben beim Skill im Lesebereich sichtbar. Sie blockieren nie einen Import.

## Grenzen und abgelehnte Archive {#limits-and-rejected-archives}

Ein Archiv wird abgelehnt, und es wird nichts gespeichert, wenn es:

- keine gültige Zip-Datei ist oder verschlüsselt ist;
- keine `SKILL.md` im Stammverzeichnis oder in genau einem Ordner der obersten Ebene hat;
- einen Pfad enthält, der den Skill-Ordner verlässt, einen symbolischen Link, einen doppelten Pfad oder einen Dateinamen, der auf gängigen Systemen ungültig ist;
- eine Grenze überschreitet: Upload-Größe (standardmäßig 10 MB), entpackte Größe (50 MB), Anzahl der Dateien (500), Ordnertiefe (10 Ebenen) oder Größe einer einzelnen Datei (10 MB).

Die Meldung nennt die verletzte Regel und, wo es passt, den Eintrag, der sie ausgelöst hat. Administratoren können die Grenzen mit den `SKILL_*`-Einstellungen im Bereitstellungshandbuch ändern.

## Einen Skill ansehen {#browsing-a-skill}

Wähle einen Skill in der Liste aus, um ihn wie einen Prompt im Lesebereich zu öffnen. Er hat eine eigene Adresse, du kannst ihn also als Lesezeichen speichern oder neu laden. Der Lesebereich zeigt die Beschreibung, die formatierten Anweisungen und die Dateiliste als Baum, beginnend mit `SKILL.md`. Ordner stehen zuerst. Du kannst den Baum mit den Pfeiltasten durchlaufen, Ordner mit der Pfeiltaste nach rechts öffnen und mit der Eingabetaste eine Datei auswählen.

**SKILL.md kopieren** kopiert die ganze Datei `SKILL.md` samt Frontmatter, bereit zum Einfügen in ein KI-Werkzeug.

Textdateien werden als schreibgeschützter Text angezeigt. Binärdateien zeigen ihre Größe und einen Download-Link. Nichts aus einem Skill wird jemals ausgeführt oder als Webseite dargestellt, und Platzhalter wie `${CLAUDE_SKILL_DIR}` bleiben einfacher Text.

## Einen Skill herunterladen {#downloading-a-skill}

**.zip herunterladen** neben **SKILL.md kopieren** liefert `<skill-name>.zip` mit genau einem Ordner darin, im Standardaufbau. Jede Datei ist identisch mit der importierten. Der Archivname verwendet die Skill-Kennung, deshalb ändert ein neuer Titel ihn nicht. Du kannst auch eine einzelne Datei aus der Ansicht herunterladen.

## Bearbeiten, ersetzen und löschen {#editing-replacing-and-deleting}

- **Details bearbeiten** im Menü **…** ändert Titel, Kategorie, Tags, Notiz und Favorit. Die Dateien bleiben unberührt, und es entsteht kein Versionsverlauf.
- **Dateien ersetzen** neben **SKILL.md kopieren** lädt ein neues Archiv hoch. Titel, Notiz, Tags, Kategorie und Favorit bleiben erhalten; Beschreibung und Kennung stammen aus der neuen `SKILL.md`. Wird das neue Archiv abgelehnt, bleibt der Skill genau so, wie er war.
- **In den Papierkorb verschieben** im Menü **…** verschiebt den Skill samt Dateien in den Papierkorb. Wähle **Rückgängig** in der Benachrichtigung oder stelle ihn unter **Einstellungen → Papierkorb** wieder her.

## Suche, Sicherungen und was Skills nicht tun {#search-backups-and-what-skills-do-not-do}

Die Suche findet einen Skill über Titel, Notiz und den Text seiner `SKILL.md`. In Skripten und anderen mitgelieferten Dateien sucht sie nicht. Skills sind in vollständigen Datenbanksicherungen enthalten und kommen nach einer Wiederherstellung unverändert zurück.

Skills sind privat für die Person, die sie importiert hat. Administratoren können jeden Skill öffnen, herunterladen und in den Papierkorb verschieben, aber nur der Eigentümer kann die Details bearbeiten oder die Dateien ersetzen. Sie haben keinen Versionsverlauf, kein Teilen und keine Platzhalter, und der Massenexport von Prompts enthält sie nicht: Lade einen Skill stattdessen aus dem Lesebereich herunter.
