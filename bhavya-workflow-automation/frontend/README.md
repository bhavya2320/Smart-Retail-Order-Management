# VyaparMitra Frontend

This is the canonical Next.js frontend. Root-level `app/` is a preserved duplicate and is not used for the implementation.

## Setup
```bash
npm install
cp .env.local.example .env.local
npm run dev
```

Set `NEXT_PUBLIC_API_URL=http://localhost:5000/api/v1`.

## Available validation
```bash
npm test
npm run lint
npm run build
```

The frontend uses `/lib/api.js` for bearer authentication and refresh-token handling. The login page is at `/login`.
