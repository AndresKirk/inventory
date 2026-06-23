# Kirkstone Inventory System

Inventory management system for Kirkstone HVAC, built with Node.js/Express and Supabase.

## Features

- Full inventory CRUD (create, read, update, delete)
- Product search with filters (name, SKU, category, low stock)
- Serial number tracking
- Stock movement logging
- Category management
- n8n webhook integration for real-time sync
- Admin authentication
- Dashboard stats

## Tech Stack

- **Backend**: Node.js + Express
- **Database**: Supabase (PostgreSQL)
- **Auth**: JSON Web Tokens
- **Deployment**: Ready for Railway, Render, or any Node.js host

## Setup

1. Install dependencies:
```bash
npm install
```

2. Copy `.env.example` to `.env` and fill in your credentials:
```bash
cp .env.example .env
```

3. Run the server:
```bash
node server.js
```

4. The app will be at `http://localhost:3001`

## API Endpoints

- `GET /api/products` - List all products
- `GET /api/products/:id` - Get a single product
- `POST /api/products` - Create a product
- `PUT /api/products/:id` - Update a product
- `DELETE /api/products/:id` - Delete a product
- `GET /api/categories` - List categories
- `POST /api/categories` - Add category
- `GET /api/stats` - Dashboard stats
- `POST /api/auth/login` - Admin login

## Deployment

### Railway
1. Push to GitHub
2. Connect repo in Railway
3. Add env vars
4. Deploy

### Render
1. Connect GitHub repo
2. Create Web Service
3. Add env vars
4. Add custom domain

See DOCS.md for detailed deployment instructions.
