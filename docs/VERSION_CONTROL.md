# Version Control Documentation

PromptVault records each prompt save in its version history so you can review changes and restore an earlier version.

## Overview

The first save creates version #1. Each later save assigns the next version number automatically.

## Key Features

### Automatic Versioning

Every update to a prompt automatically creates a new version with:

- **Version number** shown in the history
- **Timestamp**: When the version was created
- **Author**: Who made the change
- **Change note** describing what changed
- **Complete Snapshot**: Full copy of the prompt data at that point in time

### Version History View

Open a prompt and select **History** in the reading pane, or press `Alt+Shift+H`. The timeline starts with the 20 newest versions. Each entry shows its version number, date, time, author, and change note. Use **Load older versions** to browse more snapshots and **Version details** to inspect a snapshot ID.

### Version Comparison

Select a snapshot to see an inline comparison with its previous version, or with the current version when an older snapshot has no predecessor. Prompt title, content, and notes emphasize changed characters. The old and new values are marked with `−` and `+`.

### Restore a Version

Users with edit access can select a past snapshot and choose **Restore this version**. The inline confirmation identifies the version and when it was saved. Confirming creates and selects a new snapshot, keeping the earlier history.

## Multi-Language Support

The version control UI is available in multiple languages:

- English
- French
- Spanish
- German

The interface will automatically match your application language preference.

## Usage Examples

### Creating a New Version

When you edit a prompt and save it:

1. Make your changes to the prompt title, content, category, tags, or notes
2. Optionally add a note under **What did you change?**
3. Click **Save**. The next version is created with your note. A blank note is saved as “Created” on the first save or “Edited” on later saves.

### Setting or Copying a Version Label

Open **Advanced** in the editor to see or set a semantic version label such as `1.0.0`. Saving a lower label shows a warning.

Choose **Copy with version label** from the prompt card’s menu to copy the prompt with its semantic version label. Set a label in **Advanced** to use this action. If the prompt starts with frontmatter that has `name` and `description`, as a `SKILL.md` does, the label is written there as `metadata.version`. Otherwise it is added as a comment on the last line.

### Link to a Snapshot

Choose **History** and select a snapshot, then copy the browser address. Readers with access to the prompt can open the link directly, including snapshots outside the first page.

## Best Practices

### Change Notes

A change note can explain why you made an edit.

- **Good**: "Simplified language for better AI understanding"
- **Good**: "Added examples to clarify expected output format"
- **Bad**: "Updated prompt"
- **Bad**: "Changes"

### When to Use Revert

Use the revert feature when:

- You need to undo recent changes that didn't work well
- You want to compare different approaches by switching between versions
- You accidentally made unwanted modifications
- You want to return to a known-good state

### Version Comparison Tips

- Compare adjacent versions to see incremental changes
- Compare distant versions to see the full evolution
- Use character-level diff to spot subtle changes like punctuation
- Review the change notes to understand the context of changes

## Integration with Other Features

### Backup System

The version control system works seamlessly with PromptVault's backup system:

- Backups preserve all versions of all prompts
- Restoring from a backup maintains version history integrity
- Pre-operation backups ensure version data is never lost during destructive operations

### Import/Export

When exporting prompts:

- You can optionally include version history in exports
- JSON exports preserve all version metadata
- CSV and Markdown exports focus on the current version

When importing prompts:

- Imported prompts create new initial versions
- Existing prompts that are updated create new versions with import metadata

## Technical Details

### Version Storage

Versions are stored immutably in the database:

- Each version is a complete snapshot of the prompt at that point in time
- Versions are never modified after creation
- The version history is append-only for data integrity

### Performance

The version control system is optimized for performance:

- Version lists support pagination for prompts with many versions
- Diff calculations are performed server-side with efficient algorithms
- Character-level diffs use optimized diffing libraries

### API Endpoints

Version control is accessible via REST API:

- `GET /api/prompts/{id}/versions` - List versions in pages of 20 by default
- `GET /api/prompts/{id}/versions/{version_id}` - Get specific version
- `POST /api/prompts/{id}/versions/{version_id}/revert` - Revert to version
- `GET /api/prompts/{id}/versions/compare?v1={id1}&v2={id2}` - Compare versions

For complete API documentation, see [Application Specification](SPECS/SPEC_APP.md).

## Troubleshooting

### Version History Not Showing

If the History tab is empty:

1. Ensure the prompt has been saved at least once
2. Check that you have permission to view the prompt
3. Verify the prompt ID is valid

### Diff Not Displaying Correctly

If character-level diffs appear incorrect:

1. Refresh the comparison view
2. Ensure both versions exist and are accessible
3. Check the browser console for JavaScript errors

### Revert Not Working

If reverting to a previous version fails:

1. Verify you have edit permissions for the prompt
2. Ensure the target version exists
3. Check for any validation errors in the version data

## Security Considerations

The version control system follows security best practices:

- **Access Control**: Users can only view/revert versions of prompts they have permission to access
- **Audit Trail**: All version operations are logged for security auditing
- **Data Integrity**: Immutable versions ensure historical data cannot be tampered with
- **XSS Prevention**: All diff content is properly escaped before rendering

## Future Enhancements

Planned improvements to the version control system include:

- Visual diff tools with side-by-side comparison
- Branch and merge capabilities for collaborative editing
- Diff statistics showing addition/deletion counts
- Automated version tagging based on significant changes
- Export version history to Git format

For the complete roadmap, see [ROADMAP.md](ROADMAP.md).

---

**Need Help?** If you have questions or issues with version control, please [open an issue](https://github.com/Medenor/PromptVault/issues) on GitHub.
