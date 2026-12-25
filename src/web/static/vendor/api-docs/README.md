<!-- This Source Code Form is subject to the terms of the Mozilla Public
     License, v. 2.0. If a copy of the MPL was not distributed with this
     file, You can obtain one at https://mozilla.org/MPL/2.0/. -->

# API documentation assets

These are the prebuilt browser assets from the pinned npm release archives.
The application serves them directly, including in its Docker image.

- [swagger-ui-dist 5.36.0](https://www.npmjs.com/package/swagger-ui-dist/v/5.36.0) provides `swagger-ui-bundle.js` and `swagger-ui.css`. Its license, notice and bundle license are included.
- [redoc 2.5.4](https://www.npmjs.com/package/redoc/v/2.5.4) provides `bundles/redoc.standalone.js`. Its license and bundle license are included.

To update, extract the same files from the new npm archives, update the versions here and run the API documentation browser spec.
