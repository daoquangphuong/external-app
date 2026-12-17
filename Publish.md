# Free4Talk External App – Publishing Guide

## 1. Overview

Free4Talk External Apps are developed and hosted by third-party developers.

To publish an app on Free4Talk, developers must:

1. Host their app using **GitHub Pages** from a public GitHub repository.
2. Prepare the required app files and information.
3. Submit a publishing request to the Free4Talk team by email.
4. Wait for Free4Talk to review the information and add the app to the app list.

Free4Talk will configure the app's endpoint and register it in the External App Store.

## 2. Hosting Requirements

### 2.1 GitHub Pages

Your app must be hosted through GitHub Pages.

Requirements:

- The GitHub repository must be public.
- GitHub Pages must be enabled for the repository.
- The app must be accessible through its GitHub Pages URL.
- The app must provide an `index.html` file at the specified app path.
- The app must provide an `icon.png` file at the same path.

Your app directory should have the following structure:

```text
your-repository/
└── your-app/
    ├── index.html
    ├── icon.png
    ├── ...
```

You may organize your source files and assets into subdirectories as needed, provided that the required files are available at the app's endpoint.

### 2.2 App Icon

Every app must provide an icon with the following specifications:

| Property          | Requirement |
| ----------------- | ----------- |
| Format            | PNG         |
| Width             | 48 pixels   |
| Height            | 48 pixels   |
| Required filename | `icon.png`  |

**The icon must be exactly 48 × 48 pixels.**

Do not use a larger or smaller image. The required dimensions must remain fixed.

## 3. App Information Requirements

When submitting your app, provide the following information:

| Field             | Description                                           | Limit                            |
| ----------------- | ----------------------------------------------------- | -------------------------------- |
| App Name          | The name displayed in Free4Talk.                      | Required, maximum 20 characters  |
| App Description   | A short description of your app.                      | Required, maximum 150 characters |
| GitHub Username   | Your GitHub account username.                         | Required                         |
| GitHub Repository | The public repository containing your app.            | Required                         |
| Path to the App   | The directory containing `index.html` and `icon.png`. | Required                         |
| Contact Email     | An email address Free4Talk can use to contact you.    | Required                         |

Make sure all information is accurate and that the repository and app files are accessible.

## 4. Submit a Publishing Request

Send an email to:

**free4talk.help@gmail.com**

Use the following email subject:

**Request Add External App on Free4Talk**

Include the following information in your email:

```text
App Name:
App Description:

GitHub Username:
GitHub Repository:
Path to the App:

Contact Email:
```

### Example email

```text
To: free4talk.help@gmail.com

Subject: Request Add External App on Free4Talk

App Name: My App
App Description: A simple application for Free4Talk users.

GitHub Username: your-github-username
GitHub Repository: your-public-repository
Path to the App: path/to/your-app

Contact Email: developer@example.com
```

Replace the example values with your actual information.

## 5. How Free4Talk Configures Your App

After receiving your request, the Free4Talk team will review the submitted information and configure your app in the External App Store.

The endpoint is generated using your GitHub username, repository name, and app path.

The standard endpoint format is:

```text
https://{github-username}.github.io/{repository}/{app-path}
```

For example, if your app is hosted at:

```text
https://your-github-username.github.io/your-repository/your-app
```

The generated resources will be:

**App URL**

Free4Talk uses the endpoint URL followed by `/index.html` as the source of the app iframe:

```text
{Endpoint URL}/index.html
```

Equivalent HTML:

```html
<iframe
  src="https://your-github-username.github.io/your-repository/your-app/index.html"
></iframe>
```

**App Icon**

Free4Talk uses the endpoint URL followed by `/icon.png` as the source of the app icon:

```text
{Endpoint URL}/icon.png
```

Equivalent HTML:

```html
<img
  src="https://your-github-username.github.io/your-repository/your-app/icon.png"
  alt="App Icon"
/>
```

The endpoint itself is configured by Free4Talk based on the information provided in your request.

## 6. Review and Publication

After submission:

1. Free4Talk reviews your app information and hosting configuration.
2. The team checks whether the required files are accessible.
3. The app is registered in the Free4Talk External App Store.
4. Free4Talk may contact you using the contact email provided if additional information or changes are needed.

Submitting a request does not guarantee publication. Free4Talk reserves the right to review and decide which apps can be listed.

## 7. Important Notes

- Your GitHub repository must remain public and accessible.
- Your GitHub Pages deployment must remain active.
- Do not rename or move the app directory after publication without notifying Free4Talk.
- Do not remove or rename `index.html` or `icon.png`.
- If you change the app's hosting location, repository, or path, contact Free4Talk so the endpoint can be updated.
- Keep your contact email up to date.
- Your app must follow the Free4Talk External App Integration Protocol and applicable security requirements.

Thank you for contributing to the Free4Talk External App ecosystem!
