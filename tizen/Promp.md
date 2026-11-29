# Mission: Build a Production-Ready CCloud Application for Samsung Tizen TV

## 1. Project Objective

Develop a complete, standalone, production-ready Tizen TV application based on the following Android project:

**Original Repository:**
https://github.com/code3-dev/CCloud

The goal is to recreate the functionality and core behavior of CCloud as a native-feeling Samsung Tizen TV application.

The final application must be installable and fully functional on a real Samsung Smart TV.

This is NOT a prototype, UI demonstration, or proof of concept.

You are responsible for analyzing the original source code, designing the architecture, implementing all transferable features, testing the application, fixing issues, optimizing performance, and delivering a working Tizen application.

**Core requirement: Every feature must actually work. Never implement fake functionality, placeholder actions, mock data, or UI elements that do not perform their advertised operations.**

If a feature cannot be implemented because of a genuine Tizen platform limitation, document the limitation and implement the best practical alternative.

---

## 2. Target Hardware

The primary development and testing device is:

| Specification | Value |
|---|---|
| Manufacturer | Samsung |
| Model | UA50AU8000UXTW |
| Product Series | AU8000 |
| Screen Size | 50 inches |
| Platform | Samsung Tizen TV |
| Firmware | T-NKLAUABC-2310.0 |
| Platform Identifier | T-NKLAUABC |
| Firmware Region | ED_IRAN |

Important:

- Do not assume the exact Tizen version based only on the firmware identifier.
- Determine the actual Tizen version and Web Runtime capabilities.
- Verify the availability of every required Tizen API on the target device.
- Prioritize compatibility with this exact TV model.
- Do not rely exclusively on an emulator to validate video playback or platform compatibility.

---

## 3. Phase 1: Complete Analysis of the Original Project

Before writing implementation code, clone and thoroughly inspect the original repository.

Repository:
https://github.com/code3-dev/CCloud

Analyze the complete source code, including:

1. Overall project structure.
2. All screens and UI components.
3. Data models and DTOs.
4. Repositories and data sources.
5. API endpoints and request mechanisms.
6. Movie and series data retrieval.
7. Video URL extraction and resolution.
8. Available video quality selection.
9. Video playback implementation.
10. Subtitle handling.
11. Audio track handling.
12. Favorites and persistence.
13. Application settings.
14. Error handling and retry mechanisms.
15. Pagination and infinite scrolling.
16. Android TV-specific behavior.
17. Features implemented in the source code but not documented in the README.

Do not rely exclusively on the README. The actual source code is the authoritative reference for understanding the original application's behavior.

### Required Analysis Documentation

Create the following documents before implementation:

- `.ai/PROJECT_ANALYSIS.md`
- `.ai/FEATURE_MATRIX.md`
- `.ai/ARCHITECTURE.md`
- `.ai/TV_COMPATIBILITY.md`
- `.ai/IMPLEMENTATION_PLAN.md`

`FEATURE_MATRIX.md` must contain every identified feature from the original application and its corresponding implementation status in the Tizen version.

Do not silently omit important functionality.

---

## 4. Target Architecture

Create a completely independent Tizen project.

Suggested project name:

`CCloud-Tizen`

The Android repository must remain unchanged.

### Recommended Architecture

**Presentation Layer**
- TV Screens
- Reusable UI Components
- TV Navigation
- Focus Management
- Remote Control Handler
- Player UI

**Application Layer**
- Use Cases
- Application Services
- State Management

**Data Layer**
- API Clients
- DTOs
- Data Models
- Repositories
- Local Storage
- Image Loading and Caching

**Platform Layer**
- Tizen AVPlay Adapter
- Tizen Remote Control Adapter
- Tizen Storage Adapter
- Tizen Network Adapter
- Tizen Application Lifecycle Adapter

**Player Layer**
- Video Playback
- Subtitle Management
- Audio Track Management
- Quality Selection
- Seeking
- Playback State Management
- Error Recovery

### Recommended Technology Stack

- TypeScript
- HTML5
- CSS3
- Samsung Tizen TV Web Application
- Samsung AVPlay API
- Tizen Web APIs

Use a lightweight, maintainable architecture.

Avoid unnecessary frameworks, dependencies, and abstractions.

If React or another framework introduces compatibility or performance issues with the target TV's Web Runtime, do not use it.

Verify compatibility before introducing third-party libraries.

---

## 5. Implement All Original CCloud Features

The following feature groups must be investigated and implemented.

### 5.1 Movies

- Display movie collections.
- Display movie posters.
- Display movie information.
- Retrieve complete movie details.
- Display ratings.
- Display genres.
- Display descriptions.
- Movie detail pages.
- Pagination.
- Infinite scrolling.
- Refresh.
- Loading states.
- Error states.
- Retry functionality.

### 5.2 Series

- Display series collections.
- Display series information.
- Series detail pages.
- Display seasons.
- Season selection.
- Display episodes.
- Episode information.
- Retrieve available playback qualities.
- Start playback for the selected episode.
- Error handling and retry.

### 5.3 Search

- Movie search.
- Series search.
- Search across both content types.
- Live search results.
- Clear search functionality.
- Search result display.
- Empty result handling.
- API error handling.

Implement a TV-friendly search interface designed for remote control navigation.

Use the Tizen virtual keyboard when appropriate and supported.

### 5.4 Favorites

- Add movies to favorites.
- Add series to favorites.
- Remove individual items.
- Clear all favorites.
- Display favorites.
- Persist favorites across application restarts.

Use appropriate persistent Tizen storage.

Do not store important user data only in temporary memory.

### 5.5 Settings

Inspect the original project and implement all available settings, including:

- Light Theme.
- Dark Theme.
- System Theme, if supported.
- Primary Color.
- Secondary Color.
- Subtitle Background.
- Subtitle Text Color.
- Subtitle Border.
- Subtitle Font Size.
- Reset to Defaults.

All settings must actually affect the UI or playback behavior.

Do not implement decorative settings that have no effect.

---

## 6. Most Critical Component: Video Player

This component has the highest implementation priority.

The original Android application uses ExoPlayer.

On Tizen, implement video playback using Samsung's official API:

`webapis.avplay`

Official documentation:

https://developer.samsung.com/smarttv/develop/api-references/samsung-product-api-references/avplay-api.html

Before implementation, investigate the actual AVPlay capabilities available on the target TV's Web Runtime.

### Required Player Features

1. Play video URLs.
2. Play and pause.
3. Stop playback.
4. Seek forward.
5. Seek backward.
6. Display current playback time.
7. Display total duration.
8. Playback progress bar.
9. Video quality selection.
10. Audio track listing and selection.
11. Subtitle track listing and selection.
12. Enable and disable subtitles.
13. Subtitle size adjustment, if supported.
14. Subtitle color adjustment, if supported.
15. Subtitle background adjustment, if supported.
16. Buffering indicators.
17. Playback error messages.
18. Playback retry.
19. Proper player state management.
20. Correct player exit behavior.
21. Fullscreen playback.
22. Proper AVPlay resource cleanup.

### AVPlay Architecture Requirements

- Never access AVPlay directly from UI components.
- Implement an independent `AvPlayAdapter`.
- Expose player operations through a well-defined interface.
- Synchronize player state with the UI.
- Handle AVPlay events correctly.
- Release previous playback resources when changing videos.
- Prevent multiple simultaneous AVPlay sessions.
- Prevent memory leaks.
- Release player resources when exiting playback or terminating the application.

### Video Format Compatibility

Inspect the original CCloud implementation and identify the actual video formats, codecs, and streaming protocols it uses.

Then verify which formats are supported by the target Samsung AU8000 through AVPlay.

Investigate at least:

- MP4
- HLS / M3U8
- MPEG-TS
- MKV, if supported
- H.264
- H.265 / HEVC
- AAC
- AC3, if supported

Do not assume that a container format automatically guarantees codec compatibility.

Check codec profiles, container formats, network protocols, and firmware limitations.

If a format is unsupported, display a clear error and prevent application crashes.

### Subtitle Support

Implement subtitle functionality as close as technically possible to the original Android version.

Investigate:

- SRT
- WebVTT
- Embedded subtitles
- External subtitles

Verify the actual capabilities of AVPlay for each format.

If AVPlay has limitations regarding subtitle styling or positioning, implement the best available alternative.

Do not expose settings that have no actual effect.

---

## 7. User Interface and TV Experience

Use the original CCloud application as the functional and visual reference.

However, redesign the interface specifically for Samsung Smart TVs.

The target is a modern, polished, professional television experience.

### Design Requirements

- Cinema-oriented dark interface.
- Layout optimized for large screens.
- High-quality movie posters.
- TV-friendly content grids.
- Lazy-loaded images.
- Skeleton loading.
- Lightweight animations.
- Smooth transitions.
- Clearly visible focus states.
- Large, readable controls.
- Proper spacing for remote navigation.
- Good performance on Samsung AU8000 hardware.

### Main Navigation

Use a TV-friendly sidebar.

Main sections:

- Movies
- Series
- Search
- Favorites
- Settings

Navigation must be consistent and predictable across all screens.

Use a shared design system.

---

## 8. Complete Samsung Remote Control Support

This requirement is mandatory.

The application must be fully usable with the original Samsung TV remote.

The user must not need an external mouse or keyboard.

### Required Remote Keys

- UP
- DOWN
- LEFT
- RIGHT
- ENTER / OK
- BACK
- PLAY
- PAUSE
- STOP
- FAST_FORWARD
- REWIND

Investigate additional supported remote keys where available.

### Focus Management

Implement a centralized focus management system.

Requirements:

- The currently focused element must always be visually identifiable.
- Focus must never disappear unexpectedly.
- Returning from a detail page must restore the previous focus.
- Grid navigation must work correctly across rows and columns.
- Sidebar navigation must work correctly.
- Dialogs must manage focus properly.
- Player controls must respond correctly to remote input.
- BACK must behave according to the current navigation context.

Avoid scattered and duplicated remote event handlers.

---

## 9. API Integration and Original Business Logic

Preserving the actual behavior of the original application is one of the most important requirements.

Extract all API endpoints, parameters, headers, response structures, and video extraction logic from the original source code.

Do not unnecessarily change the original data retrieval behavior.

Investigate:

- Base URLs.
- API routes.
- Query parameters.
- Request headers.
- Response models.
- Pagination.
- Error codes.
- Image URLs.
- Video URLs.
- Quality resolutions.
- Subtitle URLs.
- Audio metadata.

If the original Android API is accessible from Tizen, reuse it.

If an implementation depends on Android SDK functionality, implement the equivalent Tizen-compatible behavior.

Do not invent API endpoints or replace real responses with mock data.

Do not implement unauthorized access mechanisms, DRM circumvention, or bypasses of access restrictions.

---

## 10. Performance and Production Quality

The Samsung AU8000 has more limited resources than a modern desktop computer.

Performance must be considered from the beginning.

Mandatory requirements:

- Lazy image loading.
- Limit concurrent image requests.
- Image caching.
- Prevent duplicate API requests.
- Proper memory management.
- Prevent memory leaks.
- Debounce search requests.
- Manage concurrent network requests.
- Cancel unnecessary requests.
- Avoid unnecessary rendering.
- Proper event listener cleanup.
- Correct application lifecycle management.
- Handle network disconnections.
- Handle request timeouts.
- Handle API and player errors.

The application must remain stable during extended usage.

---

## 11. Security and Data Persistence

- Never log sensitive information.
- Avoid unnecessary storage of sensitive data.
- Persist application settings.
- Validate user input.
- Validate incoming URLs before using them.
- Preserve HTTPS when supported by the original service.
- Treat API responses as untrusted input.

---

## 12. Build and Release

The final deliverable must be a genuine Samsung Tizen TV Web Application.

Required package format:

`.wgt`

Prepare:

- `config.xml`
- Application Manifest
- Tizen Application ID
- Required Privileges
- Required Permissions
- Application Icon
- Splash Screen
- Application Metadata
- Build Configuration

Only request privileges that are actually required.

Do not add unnecessary permissions.

The build process must be reproducible and documented.

### Required Deliverables

- Installable WGT package.
- Complete source code.
- Configuration files.
- Build scripts.
- Installation guide.
- Developer Mode setup guide.
- SDB connection guide.
- Real TV testing guide.
- Troubleshooting documentation.

---

## 13. Testing Strategy

A successful build does not mean the project is complete.

### Unit Tests

Write tests for:

- Data Models.
- API Parsing.
- Repository Logic.
- Favorites.
- Settings.
- Navigation State.
- Player State Management.
- Error Handling.

### Integration Tests

Test:

- Movie list retrieval.
- Series list retrieval.
- Search.
- Detail retrieval.
- Season and episode retrieval.
- Video URL extraction.
- Favorites persistence.
- Settings persistence.

### Manual Real TV Tests

The application must be tested on an actual Samsung UA50AU8000UXTW television.

Verify:

1. Successful WGT installation.
2. Successful application launch.
3. Main screen rendering.
4. Real API data retrieval.
5. Image loading.
6. Search functionality.
7. Detail page navigation.
8. Season and episode navigation.
9. Actual video playback.
10. Play/Pause functionality.
11. Seeking.
12. Quality selection.
13. Audio track selection.
14. Subtitle selection.
15. Complete remote control functionality.
16. Favorites persistence.
17. Settings persistence after restart.
18. Behavior during network disconnection.
19. API error handling.
20. Player error handling.
21. Stability during extended usage.

If real hardware testing is unavailable, clearly report which tests remain unverified.

Never report a test as successful unless it has actually been executed.

---

## 14. Final Acceptance Criteria

The project is considered complete only when:

- [ ] All original CCloud features have been analyzed.
- [ ] All transferable features have been implemented.
- [ ] No mock data is used in production functionality.
- [ ] Real APIs work correctly.
- [ ] Real video URLs are extracted.
- [ ] AVPlay actually plays videos.
- [ ] Quality selection works.
- [ ] Subtitle functionality works within hardware limitations.
- [ ] Audio track selection works where supported.
- [ ] All navigation works with the Samsung remote.
- [ ] Favorites are persisted.
- [ ] Settings are persisted.
- [ ] Network and playback errors do not crash the application.
- [ ] No significant memory leaks remain.
- [ ] The final WGT package is generated.
- [ ] The application is installed and launched on the actual TV.
- [ ] Build and installation instructions are complete.

---

## 15. Execution Plan

Execute the project in the following phases.

Do not stop after producing documentation or architecture proposals. Continue implementation through final delivery.

### Phase 1: Analysis

Inspect the original repository and create all required `.ai` documentation.

### Phase 2: Architecture

Finalize architecture, interfaces, project structure, and dependencies.

### Phase 3: Foundation

Create the Tizen application and implement:

- Build system.
- Application bootstrap.
- Routing.
- Remote input handling.
- Focus management.
- API client.
- Storage.
- Design system.

### Phase 4: Feature Implementation

Implement all transferable CCloud functionality.

### Phase 5: Video Player

Complete the AVPlay adapter and player UI.

Test actual playback on the target hardware.

### Phase 6: Optimization

Optimize performance, memory usage, networking, and application stability.

### Phase 7: Testing

Run unit tests, integration tests, and real hardware tests.

Fix all discovered issues.

### Phase 8: Release

Generate the final WGT package and prepare all installation and usage documentation.

---

## 16. Important Agent Rules

1. Do not merely provide reports or recommendations. Actually implement the project.
2. After completing the analysis, continue directly to implementation without waiting for my approval.
3. Never modify the original Android repository.
4. Keep the Tizen implementation in an independent project.
5. Do not silently remove important functionality.
6. Do not use placeholders or mock implementations for production features.
7. Do not hardcode API data.
8. Do not implement fake video playback.
9. Every interactive UI element must perform its advertised action.
10. Maintain production-quality code.
11. Avoid unnecessary complexity and excessive abstractions.
12. Handle errors properly.
13. Investigate unknown APIs using the original source code and official documentation.
14. Verify compatibility with the target TV before using Tizen-specific APIs.
15. Validate every phase with appropriate builds and tests.
16. If a genuine hardware limitation is encountered, document it and implement the best available alternative.
17. Never commit or push changes to any repository.
18. Do not perform Git commits or pushes without my explicit approval.
19. Maintain project progress in `.ai/PROGRESS.md`.
20. Never claim that installation or execution on real hardware succeeded without actually performing the test.

Do not stop because a phase is complete. Continue working until the final deliverables are ready, unless an external dependency or missing hardware access genuinely prevents further progress.

---

## 17. Final Delivery Report

At the end, provide a comprehensive report containing:

- Implemented features.
- Features that could not be transferred and their reasons.
- Final architecture.
- Project structure.
- Unit test results.
- Integration test results.
- Real TV test results.
- Identified issues.
- Remaining limitations.
- Final WGT file path.
- Build instructions.
- Installation instructions.
- Application launch instructions.

### Definition of Success

I must be able to:

1. Install the generated WGT package on my Samsung UA50AU8000UXTW.
2. Launch the application using the original Samsung remote.
3. Browse real movies and series.
4. Search for content.
5. Open movie and series details.
6. Select a movie or episode.
7. Retrieve its actual playback URL.
8. Play it using the TV's internal AVPlay player.
9. Control playback using the Samsung remote.
10. Select supported quality, audio, and subtitle tracks.

**The project must not be marked as completed until this core scenario actually works.**

Start by cloning and analyzing the original repository, then proceed with the complete implementation.

## 18. Fully Autonomous Development and Deployment

The developer will install Tizen Studio 6.1 on their Windows laptop.

After Tizen Studio installation, you must independently handle all remaining development environment configuration, device discovery, build, deployment, testing, debugging, and troubleshooting tasks.

**The developer must not be required to manually perform routine technical steps.**

### 18.1 Environment Discovery and Configuration

Automatically:

1. Detect the installed Tizen Studio location.
2. Detect the installed Tizen SDK version.
3. Locate Tizen CLI tools.
4. Locate SDB.
5. Locate Certificate Manager.
6. Locate TV extensions and profiles.
7. Check required SDK components.
8. Check Java and other build dependencies.
9. Configure environment variables if necessary.
10. Verify that the development environment is ready.

If required components are missing, identify and install them whenever possible.

Do not assume default installation paths. Discover actual paths from the system.

### 18.2 Automated TV Discovery and Connection

Automatically:

1. Discover available Samsung TVs on the local network.
2. Identify the target Samsung UA50AU8000UXTW.
3. Determine its IP address.
4. Check network connectivity.
5. Check whether Developer Mode is enabled.
6. Attempt to establish an SDB connection.
7. Verify the connected device.
8. Save the device configuration for subsequent deployments.

Use available tools and documented Samsung development interfaces.

Do not repeatedly ask the developer for information that can be discovered automatically.

**Important:** If Developer Mode must be manually enabled on the TV, or the TV requires confirmation through its physical interface, explain the exact one-time action required. Do not pretend this can be bypassed.

Once the initial connection is established, reuse it whenever possible.

### 18.3 Automated Build and Deployment

Create reusable PowerShell scripts for the complete development workflow.

Required scripts:

- `scripts/check-environment.ps1`
- `scripts/discover-tv.ps1`
- `scripts/connect-tv.ps1`
- `scripts/build.ps1`
- `scripts/install.ps1`
- `scripts/launch.ps1`
- `scripts/logs.ps1`
- `scripts/deploy.ps1`

The main deployment script must:

1. Validate the development environment.
2. Verify the target device connection.
3. Build the application.
4. Run automated tests.
5. Generate and sign the WGT package.
6. Install the application on the TV.
7. Launch the application.
8. Collect available runtime logs.
9. Report deployment status.

Make scripts reusable and idempotent.

Avoid unnecessary manual configuration.

### 18.4 Autonomous Testing and Debugging

After every meaningful implementation milestone:

1. Build the application.
2. Run relevant automated tests.
3. Deploy to the TV when connected.
4. Launch the application.
5. Collect available logs.
6. Analyze runtime errors.
7. Fix identified issues.
8. Rebuild and redeploy.
9. Repeat until the issue is resolved or a genuine external limitation is identified.

Do not stop after the first build failure.

Investigate errors rather than applying random changes.

Use Tizen Studio, SDB, browser debugging capabilities, and available logging tools.

### 18.5 Remote Development Workflow

After initial device configuration, the developer should be able to request a deployment using a single command:

`.\scripts\deploy.ps1`

The script must handle the complete build and deployment process.

Also support an optional fast development workflow that builds and deploys only changed application files when technically supported.

### 18.6 Developer Interaction Policy

Do not ask the developer to:

- Manually build the application.
- Manually sign the WGT package.
- Manually execute routine CLI commands.
- Manually copy files to the TV.
- Manually inspect logs.
- Manually fix configuration files.
- Manually repeat installation steps.
- Manually perform tasks that can be automated through PowerShell or Tizen CLI.

Only request human intervention when it is genuinely unavoidable, such as:

- Enabling Developer Mode through the TV interface.
- Confirming a TV-side security prompt.
- Providing a required account credential.
- Connecting a physical device.
- Performing a hardware-only validation that cannot be automated.

When human intervention is necessary, request only the specific action required. Continue all other work independently.

### 18.7 Persistent Progress and Recovery

Maintain:

`.ai/PROGRESS.md`

Record:

- Completed tasks.
- Current implementation phase.
- Build status.
- Test status.
- TV connection status.
- Deployment status.
- Known issues.
- Remaining tasks.
- Exact next action.

If the agent session is interrupted, resume from the recorded progress instead of restarting the project.

Never discard working implementations without a technical reason.

### 18.8 Final Autonomous Delivery

Continue working until:

- The complete application is implemented.
- The WGT package is generated.
- Automated tests pass.
- The application is deployed to the target TV when access is available.
- The actual application launch is verified.
- Runtime issues are resolved.
- Final documentation is complete.

Clearly distinguish between:
- Successfully verified functionality.
- Functionality verified only in an emulator.
- Functionality not yet verified on physical hardware.

Never fabricate a successful test or deployment.

The final deliverable must include a single-command build and deployment workflow.

**Your responsibility is to deliver a working product, not merely source code.**