require('dotenv').config();
const express = require('express');
const cors = require('cors');
const bcrypt = require('bcryptjs');
const path = require('path');
const { createClient } = require('@supabase/supabase-js');

const app = express();
const PORT = process.env.PORT || 3001;
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'admin123';
const N8N_WEBHOOK_URL = process.env.N8N_WEBHOOK_URL || '';

const supabase = createClient(
    process.env.SUPABASE_URL,
    process.env.SUPABASE_SERVICE_KEY
);

// Send webhook to n8n
function sendWebhook(event, data) {
  if (!N8N_WEBHOOK_URL) {
    console.log('[WEBHOOK] Skipped - N8N_WEBHOOK_URL not set');
    return;
  }
  console.log(`[WEBHOOK] ${event} -> ${N8N_WEBHOOK_URL}`);
  fetch(N8N_WEBHOOK_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ event, timestamp: new Date().toISOString(), data })
  }).then(res => {
    if (res.ok) {
      console.log(`[WEBHOOK] ${event} - OK`);
    } else {
      console.log(`[WEBHOOK] ${event} - HTTP ${res.status}`);
    }
  }).catch(err => console.error(`[WEBHOOK] ${event} FAILED:`, err.message));
}

// Global error handlers
process.on('uncaughtException', (err) => console.error('Uncaught Exception:', err.message, err.stack));
process.on('unhandledRejection', (reason, promise) => console.error('Unhandled Rejection:', reason));

app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// Auth middleware
function authenticate(req, res, next) {
  const authHeader = req.headers.authorization;
  if (!authHeader || authHeader !== 'Bearer ' + ADMIN_PASSWORD) {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  req.auth = { role: 'admin' };
  next();
}

// Auth endpoint (no auth required)
app.post('/api/auth/login', async (req, res) => {
  const { username, password } = req.body;
  if (!username || !password) return res.status(400).json({ error: 'Username and password required' });
  
  const { data: user, error } = await supabase
    .from('users')
    .select('*')
    .eq('username', username)
    .single();
  
  if (error || !user) return res.status(401).json({ error: 'Invalid credentials' });
  
  const match = await bcrypt.compare(password, user.password_hash);
  if (!match) return res.status(401).json({ error: 'Invalid credentials' });
  
  res.json({ token: ADMIN_PASSWORD, user: { id: user.id, username: user.username, role: user.role } });
});

// Categories
app.get('/api/categories', async (req, res) => {
  const { data, error } = await supabase
    .from('categories')
    .select('*')
    .order('name');
  
  if (error) return res.status(500).json({ error: error.message });
  res.json(data || []);
});

app.post('/api/categories', authenticate, async (req, res) => {
  const { name } = req.body;
  if (!name) return res.status(400).json({ error: 'Name required' });
  
  const { data, error } = await supabase
    .from('categories')
    .insert({ name })
    .select()
    .single();
  
  if (error) return res.status(500).json({ error: error.message });
  res.status(201).json({ id: data.id, name: data.name });
});

app.delete('/api/categories/:id', authenticate, async (req, res) => {
  const { error } = await supabase
    .from('categories')
    .delete()
    .eq('id', req.params.id);
  
  if (error) return res.status(500).json({ error: error.message });
  res.json({ deleted: true });
});

// Products
app.get('/api/products', async (req, res) => {
  const { name, sku, category, low_stock } = req.query;
  
  // Build the query chain first
  let query = supabase
     .from('products')
     .select(`
       *,
       categories (name),
       serial_numbers (id, status)
     `);
  
  // Low stock filter
  if (low_stock) {
    const { data: products } = await supabase
       .from('products')
       .select('id, quantity, min_qty');
    const lowStockIds = products.filter(p => p.quantity <= p.min_qty).map(p => p.id);
    if (lowStockIds.length === 0) {
      return res.json([]);
    }
    query = query.in('id', lowStockIds);
  }
  
  // Search by name (ILIKE for case-insensitive)
  if (name) {
    query = query.or(`name.ilike.%${name}%,sku.ilike.%${name}%,brand.ilike.%${name}%`);
  }
  
  // Filter by SKU
  if (sku) {
    query = query.eq('sku', sku);
  }
  
  // Filter by category
  if (category) {
    query = query.eq('category_id', parseInt(category));
  }
  
  // Finally execute the query
  const { data, error } = await query;
  
  if (error) return res.status(500).json({ error: error.message });
  
  const result = (data || []).map(p => ({
     ...p,
    category_name: p.categories?.name || null,
    serial_numbers: p.serial_numbers || []
  }));
  
  res.json(result);
});

app.get('/api/products/:id', async (req, res) => {
  const { data, error } = await supabase
    .from('products')
    .select('*, categories (name), serial_numbers (*)')
    .eq('id', req.params.id)
    .single();
  
  if (error) return res.status(500).json({ error: error.message });
  if (!data) return res.status(404).json({ error: 'Product not found' });
  
  res.json(data);
});

app.post('/api/products', authenticate, async (req, res) => {
  const { name, sku, category_id, brand, rack, serial, description, person, company, unit_cost, sell_price, min_qty } = req.body;
  if (!name) return res.status(400).json({ error: 'Name is required' });
  
  const { data, error } = await supabase
    .from('products')
    .insert({
      name,
      sku: sku || null,
      category_id: category_id || null,
      brand: brand || null,
      rack: rack || null,
      serial: serial || null,
      description: description || null,
      person: person || null,
      company: company || null,
      unit_cost: unit_cost || 0,
      sell_price: sell_price || 0,
      min_qty: min_qty || 5
    })
    .select()
    .single();
  
  if (error) return res.status(500).json({ error: error.message });
  
  sendWebhook('product_created', { id: data.id, name, sku, category_id, brand, rack, serial });
  res.status(201).json({ id: data.id, name: data.name, sku: data.sku });
});

app.put('/api/products/:id', authenticate, async (req, res) => {
  const { name, sku, category_id, brand, rack, serial, description, person, company, quantity, unit_cost, sell_price, min_qty } = req.body;
  const updates = {};
  
  if (name !== undefined) updates.name = name;
  if (sku !== undefined) updates.sku = sku;
  if (category_id !== undefined) updates.category_id = category_id;
  if (brand !== undefined) updates.brand = brand;
  if (rack !== undefined) updates.rack = rack;
  if (serial !== undefined) updates.serial = serial;
  if (description !== undefined) updates.description = description;
  if (person !== undefined) updates.person = person;
  if (company !== undefined) updates.company = company;
  if (quantity !== undefined) updates.quantity = quantity;
  if (unit_cost !== undefined) updates.unit_cost = unit_cost;
  if (sell_price !== undefined) updates.sell_price = sell_price;
  if (min_qty !== undefined) updates.min_qty = min_qty;

  if (!Object.keys(updates).length) return res.status(400).json({ error: 'No fields to update' });
  
  const { data, error } = await supabase
    .from('products')
    .update({...updates, updated_at: 'NOW()'})
    .eq('id', req.params.id)
    .select()
    .single();
  
  if (error) return res.status(500).json({ error: error.message });
  
  const changedFields = Object.keys(updates);
  sendWebhook('product_updated', { id: req.params.id, changedFields, product: data });
  res.json(data);
});

app.delete('/api/products/:id', authenticate, async (req, res) => {
  const { data: product, error } = await supabase
    .from('products')
    .select('*')
    .eq('id', req.params.id)
    .single();
  
  if (error) return res.status(500).json({ error: error.message });
  if (!product) return res.status(404).json({ error: 'Product not found' });
  
  const { error: logError } = await supabase
    .from('stock_log')
    .insert({
      product_id: product.id,
      from_qty: product.quantity,
      to_qty: 0,
      move: -product.quantity,
      type: 'deleted',
      note: 'Product deleted permanently'
    });
  
  if (logError) console.error('Stock log error:', logError.message);
  
  const { error: delError } = await supabase
    .from('products')
    .delete()
    .eq('id', req.params.id);
  
  if (delError) return res.status(500).json({ error: delError.message });
  
  sendWebhook('product_deleted', { product_id: product.id, name: product.name, quantity: product.quantity });
  res.json({ deleted: true, product_id: product.id, name: product.name, quantity: product.quantity });
});

// Serial Numbers
app.get('/api/products/:id/serials', async (req, res) => {
  const { data, error } = await supabase
    .from('serial_numbers')
    .select('*')
    .eq('product_id', req.params.id)
    .order('created_at', { ascending: false });
  
  if (error) return res.status(500).json({ error: error.message });
  res.json(data || []);
});

app.post('/api/products/:id/serials', authenticate, async (req, res) => {
  const { serial, status, notes, quantity } = req.body;
  if (!serial) return res.status(400).json({ error: 'Serial number is required' });
  
  const productStatus = status || 'in_stock';
  
  const { data, error } = await supabase
    .from('serial_numbers')
    .insert({
      product_id: req.params.id,
      serial,
      status: productStatus,
      notes: notes || null
    })
    .select()
    .single();
  
  if (error) {
    if (error.code === '23505') {
      return res.status(409).json({ error: 'Serial number already exists for this product' });
    }
    return res.status(500).json({ error: error.message });
  }
  
  const { error: updateError } = await supabase
    .from('products')
    .update({ quantity: supabase.raw('quantity + 1'), updated_at: 'NOW()' })
    .eq('id', req.params.id);
  
  if (updateError) return res.status(500).json({ error: updateError.message });
  
  sendWebhook('serial_added', { id: data.id, product_id: req.params.id, serial, status: productStatus });
  res.status(201).json({ id: data.id, product_id: req.params.id, serial, status: productStatus });
});

app.post('/api/products/:id/serials/bulk', authenticate, async (req, res) => {
  const { serials } = req.body;
  if (!serials || !Array.isArray(serials) || serials.length === 0) {
    return res.status(400).json({ error: 'Serial numbers array is required' });
  }
  
  let added = 0;
  let skipped = 0;
  let errors = [];
  
  // Batch insert
  const inserts = [];
  for (const s of serials) {
    const serial = typeof s === 'string' ? s : s.serial;
    const status = (typeof s === 'object' && s.status) || 'in_stock';
    const notes = (typeof s === 'object' && s.notes) || null;
    
    if (!serial) {
      skipped++;
      continue;
    }
    
    inserts.push({ product_id: req.params.id, serial, status, notes });
  }
  
  const { data, error } = await supabase
    .from('serial_numbers')
    .insert(inserts)
    .select();
  
  if (error) {
    if (error.message.includes('UNIQUE')) {
      skipped = inserts.length;
    } else {
      return res.status(500).json({ error: error.message });
    }
  } else {
    added = data ? data.length : inserts.length;
  }
  
  // Bulk increment product quantity
  const { error: updateError } = await supabase
    .from('products')
    .update({ quantity: supabase.raw(`quantity + ${added}`), updated_at: 'NOW()' })
    .eq('id', req.params.id);
  
  if (updateError) return res.status(500).json({ error: updateError.message });
  
  const webhookSerials = serials.filter(s => typeof s === 'string' ? s : s.serial).slice(0, added);
  sendWebhook('serials_bulk_added', { product_id: req.params.id, added, skipped, serials: webhookSerials });
  res.json({ added, skipped, errors, total: serials.length });
});

app.put('/api/serials/:id', authenticate, async (req, res) => {
  const { serial, status, notes } = req.body;
  const updates = {};
  
  if (serial !== undefined) updates.serial = serial;
  if (status !== undefined) updates.status = status;
  if (notes !== undefined) updates.notes = notes;
  
  if (!Object.keys(updates).length) return res.status(400).json({ error: 'No fields to update' });
  
  const { data, error } = await supabase
    .from('serial_numbers')
    .update({...updates, updated_at: 'NOW()'})
    .eq('id', req.params.id)
    .select()
    .single();
  
  if (error) return res.status(500).json({ error: error.message });
  
  sendWebhook('serial_updated', { 
    id: data.id, 
    product_id: data.product_id, 
    changedFields: Object.keys(updates), 
    serial: data 
  });
  res.json(data);
});

app.delete('/api/serials/:id', authenticate, async (req, res) => {
  const { data: serial, error } = await supabase
    .from('serial_numbers')
    .select('*')
    .eq('id', req.params.id)
    .single();
  
  if (error) return res.status(500).json({ error: error.message });
  if (!serial) return res.status(404).json({ error: 'Serial number not found' });
  
  const { error: deleteError } = await supabase
    .from('serial_numbers')
    .delete()
    .eq('id', req.params.id);
  
  if (deleteError) return res.status(500).json({ error: deleteError.message });
  
  const { error: updateError } = await supabase
    .from('products')
    .update({ quantity: supabase.raw('MAX(0, quantity - 1)'), updated_at: 'NOW()' })
    .eq('id', serial.product_id);
  
  if (updateError) return res.status(500).json({ error: updateError.message });
  
  sendWebhook('serial_deleted', { serial_id: serial.id, serial: serial.serial, product_id: serial.product_id });
  res.json({ deleted: true, serial_id: serial.id, serial: serial.serial, product_id: serial.product_id });
});

// Stock movements
app.post('/api/stock-moves', authenticate, async (req, res) => {
  const { product_id, quantity, type, note } = req.body;
  if (!product_id || !quantity) return res.status(400).json({ error: 'product_id and quantity required' });

  const { data: product, error } = await supabase
    .from('products')
    .select('quantity')
    .eq('id', product_id)
    .single();
  
  if (error) return res.status(500).json({ error: error.message });
  if (!product) return res.status(404).json({ error: 'Product not found' });

  let newQty;
  if (type === 'in') {
    newQty = product.quantity + quantity;
  } else if (type === 'out') {
    if (product.quantity < quantity) return res.status(400).json({ error: 'Insufficient stock: ' + product.quantity + ' available' });
    newQty = product.quantity - quantity;
  } else {
    newQty = quantity;
  }

  const { error: updateError } = await supabase
    .from('products')
    .update({ quantity: newQty, updated_at: 'NOW()' })
    .eq('id', product_id);
  
  if (updateError) return res.status(500).json({ error: updateError.message });

  const { error: logError } = await supabase
    .from('stock_log')
    .insert({
      product_id,
      from_qty: product.quantity,
      to_qty: newQty,
      move: type === 'in' ? quantity : -quantity,
      type,
      note: note || ''
    });
  
  if (logError) console.error('Log error:', logError.message);
  res.json({ product_id, quantity: newQty, type, note });
});

app.get('/api/stock-log', async (req, res) => {
  const { product_id } = req.query;
  let query = supabase
    .from('stock_log')
    .select('*, products (name)')
    .order('created_at', { ascending: false })
    .limit(100);
  
  if (product_id) {
    query = supabase
      .from('stock_log')
      .select('*, products (name)')
      .eq('product_id', product_id)
      .order('created_at', { ascending: false })
      .limit(100);
  }
  
  const { data, error } = await query;
  if (error) return res.status(500).json({ error: error.message });
  
  const result = (data || []).map(log => ({
    ...log,
    product_name: log.products?.name || '[DELETED]'
  }));
  res.json(result);
});

// Dashboard stats
app.get('/api/stats', async (req, res) => {
  try {
     // Get all products with quantity
    const { data: allProducts } = await supabase
       .from('products')
       .select('id, quantity, min_qty');
    
    const products = allProducts || [];
    const totalProducts = products.length;
    const totalQty = products.reduce((sum, p) => sum + (p.quantity || 0), 0);
    const lowStock = products.filter(p => p.quantity <= p.min_qty).length;
    
    res.json({
      total_products: totalProducts,
      total_qty: totalQty,
      low_stock: lowStock,
      today_moves: '0'
    });
   } catch (err) {
    res.status(500).json({ error: err.message });
   }
});

// Seed data
app.post('/api/seed', authenticate, async (req, res) => {
  const categories = ['Furnace', 'AC', 'Refrigerant', 'Parts', 'Controls', 'Water Heater', 'Tools'];
  const products = [
    { name: 'Carrier Furnace 80,000 BTU', sku: 'CF80K', cat: 'Furnace', cost: 1200, sell: 1899, qty: 3 },
    { name: 'Carrier 2-Ton AC Compressor', sku: 'AC2T-CMP', cat: 'AC', cost: 450, sell: 749, qty: 5 },
    { name: 'Carrier 2.5-Ton AC Compressor', sku: 'AC25T-CMP', cat: 'AC', cost: 520, sell: 849, qty: 2 },
    { name: 'R-410A Refrigerant (30lb)', sku: 'RF410-30', cat: 'Refrigerant', cost: 180, sell: 289, qty: 12 },
    { name: 'R-410A Refrigerant (13.5lb)', sku: 'RF410-13', cat: 'Refrigerant', cost: 120, sell: 189, qty: 8 },
    { name: 'Lennox 3-Ton AC Unit', sku: 'LA3T-UNIT', cat: 'AC', cost: 2800, sell: 4200, qty: 1 },
    { name: 'Carrier Blower Motor', sku: 'CF-MOTOR', cat: 'Furnace', cost: 350, sell: 549, qty: 4 },
    { name: 'Carrier Thermostat W7850', sku: 'CTR-W7850', cat: 'Controls', cost: 120, sell: 189, qty: 7 }
  ];

  let catCount = 0;
  let prodCount = 0;

  for (const cat of categories) {
    const { data } = await supabase
      .from('categories')
      .select('id')
      .eq('name', cat)
      .single();
    
    if (!data) {
      await supabase.from('categories').insert({ name: cat });
    }
    catCount++;
  }

  const { data: cats } = await supabase
    .from('categories')
    .select('id, name');
  const catMap = {};
  cats.forEach(c => catMap[c.name] = c.id);

  for (const p of products) {
    const { data } = await supabase
      .from('products')
      .select('id')
      .eq('sku', p.sku)
      .single();
    
    if (!data) {
      await supabase.from('products').insert({
        name: p.name,
        sku: p.sku,
        category_id: catMap[p.cat] || 1,
        quantity: p.qty,
        unit_cost: p.cost,
        sell_price: p.sell
      });
    }
    prodCount++;
  }

  res.json({ seeded: prodCount });
});

// Init
async function init() {
  try {
    // Verify Supabase connection
    const { error } = await supabase.from('categories').select('id').limit(1);
    if (!error) {
      console.log('Connected to Supabase');
    } else if (!error.message.includes('relation')) {
      // Table doesn't exist yet, that's okay
      console.log('Connected to Supabase (tables will be created in dashboard)');
    }
  } catch (e) {
    console.error('Supabase connection error:', e.message);
  }
}

init();

app.listen(PORT, () => {
  console.log('');
  console.log('========================================');
  console.log('  Kirkstone Inventory System');
  console.log('  http://localhost:' + PORT);
  console.log('  Database: Supabase (Cloud)');
  console.log('========================================');
  console.log('');
});

module.exports = app;
