# Revontech TV — Admin Panel

A separate web application for managing the Revontech TV platform.

## Why a separate app?

Previously the admin panel lived inside the user app at `/admin/*` routes. This had two problems:

1. **Security:** The user-facing app's auth context contained admin login logic, increasing the attack surface.
2. **Deployment:** Admin and user were forced to share the same host.

This admin app is now completely isolated:

- Its own Vite project, build, and dependencies
- Its own Firebase auth context (admin-only)
- Deployed independently (e.g. on a separate subdomain like `admin.revontechtv.online`)
- Search engines are blocked via `noindex,nofollow`

## Security model

Admin status is determined **only** by the existence of a document at `admins/{uid}` in Firestore. There is no email-pattern check or any other automatic grant.

The previous loophole — *"any email not ending in `@chtv.app` is automatically admin"* — has been completely removed both from the client and from the Firestore rules.

### Granting admin access to a user

1. Have the user create a normal account on the user app
2. Find their Firebase Auth UID in the Firebase Console → Authentication
3. In Firestore, go to the `admins` collection
4. Create a new document with the user's UID as the document ID (empty body `{}` is fine)
5. They can now log in here at `/login` with their email + password

The `admins` collection is locked from all client writes via Firestore rules. Only the Firebase Console (or a server-side admin SDK) can write to it.

## Getting started

```bash
cd admin
cp .env.example .env
# fill in your Firebase keys in .env (same values as the user app)
npm install
npm run dev
```

The admin panel runs on **port 8081** by default. The user app runs on **8080**.

## Build & deploy

```bash
npm run build
```

Output is in `dist/`. Deploy to any static host (Vercel, Netlify, Firebase Hosting, etc).

### Vercel example (separate project)

Create a new Vercel project, set the root directory to `admin/`, framework to Vite, and add the same Firebase env vars. Point a subdomain like `admin.revontechtv.online` at it.

## Routes

| Path             | Purpose            |
|------------------|--------------------|
| `/login`         | Admin login        |
| `/`              | Dashboard          |
| `/channels`      | Manage channels    |
| `/slider`        | Manage slider      |
| `/plans`         | Manage plans       |
| `/payments`      | View payments      |
| `/token`         | CDN token          |
| `/users`         | User management    |
| `/referrals`     | Referral tracking  |
| `/notifications` | Send notifications |
| `/settings`      | Site settings      |
| `/ads`           | Manage ads         |
