---
title: Prompts verwalten
sidebar_position: 1
---

# Prompts verwalten

Die Hauptseite von PromptVault zeigt die Liste Ihrer Prompts und Skills neben einem Lesebereich: Überfliegen Sie links die Titel, wählen Sie einen aus und lesen Sie ihn rechts vollständig, ohne einen Dialog zu öffnen.

## Orientierung in PromptVault {#finding-your-way-around}

Jede Seite der angemeldeten Anwendung zeigt dieselbe obere Leiste, sodass die Navigation immer am gleichen Ort ist.

- **Ansichten.** **Bibliothek**, **Favoriten**, **Mit mir geteilt** und **Skills** stehen nebeneinander in der Leiste. Jede Ansicht hat eine eigene Adresse (`/favorites`, `/shared` und `/skills`; die Bibliothek ist die Startseite), sodass Sie sie als Lesezeichen speichern, in einem neuen Tab öffnen oder die Seite neu laden können, ohne Ihre Position zu verlieren. Die Bibliothek listet Prompts und Skills gemeinsam; die drei anderen Ansichten zeigen einen Ausschnitt davon.
- **Neu.** Die blaue Schaltfläche öffnet ein Menü zum Erstellen eines Prompts oder zum Importieren eines [Skills](./skills.md).
- **Einstellungen.** Dieses Menü enthält **Organisieren** ([**Kategorien**](./categories.md) und [**Tags**](./tags.md)), [**Importieren/Exportieren**](./import-export.md), [**Sicherungen**](./backups.md), **Profil**, **Verwaltung** (nur für Administratoren) und **Dokumentation**.
- **Konto.** Dieses Menü enthält die Sprachauswahl, **Profil** und **Abmelden**. Ist die Authentifizierung deaktiviert, entfallen **Mit mir geteilt**, **Profil** und **Abmelden**, und das Menü bietet nur noch die Sprache an.
- **Kleine Bildschirme.** Die Schaltfläche **Menü** öffnet eine Schublade mit denselben Einträgen. Die Such- und Filtersteuerung wandert in ein Feld **Filter** am Anfang der Liste. Zwischen 1024 und 1279 Pixeln Breite liegt sie stattdessen in einer Werkzeugleiste über der Liste.

## Einen Prompt lesen {#reading-a-prompt}

Jede Zeile zeigt den Titel, bei Favoriten einen Stern, das Datum der letzten Änderung, die Kategorie und bis zu drei Tags. Wählen Sie eine Zeile aus, um den Prompt im Lesebereich zu öffnen, mit vollständigem Text, Kategorie, Tags, Version, letzter Änderung und Eigentümer.

- **Kopieren** kopiert den Prompt. Enthält er [Platzhalter](./placeholders.md), füllen Sie diese zuerst über dem Text aus.
- **Rohtext** und **Formatiert** über dem Text wechseln zwischen dem Text, wie er geschrieben ist, und seiner Markdown-Formatierung: Überschriften, Listen, Codeblöcke und Tabellen. Rohtext ist die Voreinstellung, und der Browser merkt sich Ihre Wahl. Platzhalter bleiben in beiden Ansichten hervorgehoben, und **Kopieren** kopiert immer den Rohtext.
- Das Menü **…** enthält **Bearbeiten**, das Kopieren mit Versionsangabe, **Verlauf**, **Teilen** und **In den Papierkorb verschieben**. Sie sehen nur die Aktionen, die Ihr Zugriff erlaubt.
- Das Kontrollkästchen einer Zeile wählt sie für Sammelaktionen aus. Am Lesebereich ändert es nichts.

Skills stehen in derselben Liste und tragen die Markierung **Skill**. Wenn Sie einen [Skill](./skills.md) auswählen, öffnet er sich wie ein Prompt im Lesebereich, mit **SKILL.md kopieren** als Hauptaktion.

## Auf einen Prompt verlinken {#linking-to-a-prompt}

Jeder Prompt hat eine eigene Adresse, zum Beispiel `/prompts/42`. Speichern Sie sie als Lesezeichen, laden Sie sie neu oder schicken Sie sie jemandem mit Zugriff; **Zurück** und **Vorwärts** im Browser wechseln zwischen den geöffneten Prompts. Ein aus **Favoriten** oder **Mit mir geteilt** geöffneter Prompt behält diese Ansicht in der Adresse. Auch Skills haben eine Adresse, zum Beispiel `/skills/12` in der Ansicht **Skills**.

Öffnen Sie die Adresse eines gelöschten oder für Sie nicht zugänglichen Prompts, meldet der Lesebereich, dass der Prompt nicht verfügbar ist. Sind Sie abgemeldet, melden Sie sich zuerst an und gelangen dann zum Prompt zurück.

## Mit der Tastatur {#using-the-keyboard}

| Taste | In der Liste oder im Lesebereich |
| --- | --- |
| **↑** / **↓** | Vorherige oder nächste Zeile; der Lesebereich folgt |
| **Pos1** / **Ende** | Erste oder letzte geladene Zeile |
| **Eingabe** | In den Lesebereich wechseln |
| **Esc** | Vom Lesebereich zurück zur ausgewählten Zeile |
| Buchstaben | Zum nächsten Titel springen, der so beginnt |

## Auf dem Smartphone {#on-a-phone}

Unter 1024 Pixeln Breite füllt die Liste den Bildschirm, und ein Prompt öffnet sich im Vollbild mit **Kopieren** am unteren Rand. Die Zurück-Schaltfläche oben oder die Zurück-Taste des Browsers führt zur Liste an dieselbe Stelle. Wischen Sie eine Zeile nach links, um sie (nach Bestätigung) in den Papierkorb zu verschieben, oder nach rechts, um sie zu bearbeiten.

## Einen Prompt erstellen {#creating-a-prompt}

Für einen neuen Prompt brauchen Sie einen Titel und Inhalt. Kategorie, Tags und Änderungsnotiz sind optional. Beim ersten Speichern entsteht Version #1 im [Versionsverlauf](./versioning.md).

## Einen Prompt bearbeiten {#editing-a-prompt}

Jede Bearbeitung speichert automatisch die nächste nummerierte Version. Unter **Was haben Sie geändert? (optional)** können Sie eine Notiz für den Verlauf hinzufügen.

## Einen Prompt löschen {#deleting-a-prompt}

Wenn du einen Prompt oder Skill in den Papierkorb verschiebst, verschwindet er aus den aktiven Ansichten. Verlauf, Dateien und Freigaben bleiben erhalten. Wähle **Rückgängig** oder öffne **Einstellungen → Papierkorb**, um ihn wiederherzustellen.

Nach 30 Tagen können Einträge automatisch gelöscht werden. **Endgültig löschen** entfernt den Eintrag, seine Versionen, Dateien und Freigaben sofort nach der Bestätigung. Eigentümer verwalten ihre eigenen Einträge, Administratoren alle Einträge. Ohne Authentifizierung kann jeder den Papierkorb verwalten.

## Favorisieren {#favoriting}

Markieren Sie einen Prompt mit dem Stern im Lesebereich als Favorit; Favoriten zeigen in der Liste einen Stern. Öffnen Sie **Favoriten** in der oberen Leiste, um nur die von Ihnen am häufigsten genutzten Prompts zu sehen. Nur der Eigentümer des Prompts kann dessen Favoritenstatus umschalten — Favorisieren ist eine persönliche Markierung, keine geteilte. Der Eigentümer eines Skills nutzt denselben Stern im Lesebereich.

## Filtern und Durchsuchen {#filtering-and-browsing}

In jeder Ansicht kann die Liste nach [Kategorie](./categories.md), nach [Tag](./tags.md) oder nach einer [Such](./search.md)-Anfrage gefiltert werden, und die Ergebnisse werden paginiert — siehe [Pagination](./pagination.md) für die Funktionsweise von „Mehr laden" bei großen Bibliotheken. Beim Filtern bleibt der geöffnete Prompt sichtbar.
