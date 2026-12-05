const express = require('express');
const { supabaseAdmin } = require('../config/supabase');

const router = express.Router();

// Columns safe to expose on public vendor endpoints. Never use select('*') on
// vendors in a public route: the table holds password hashes, OTPs and contact data.
const PUBLIC_VENDOR_COLUMNS = [
  'id',
  'business_name',
  'business_type',
  'business_website',
  'description',
  'categories',
  'city',
  'state',
  'country',
  'profile_photo',
  'verified',
  'created_at'
].join(',');

// Parse a positive integer query param, falling back to a default and capping at max.
const toPositiveInt = (value, fallback, max = Infinity) => {
  const n = parseInt(value, 10);
  if (!Number.isFinite(n) || n < 1) return fallback;
  return Math.min(n, max);
};

// Strip characters that have meaning in PostgREST filter strings (, ( ) etc.)
// so user input cannot alter the structure of an .or() filter.
const sanitizeSearch = (value) =>
  String(value || '')
    .replace(/[,()*%\\:"']/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 100);

/**
 * @swagger
 * /api/products:
 *   get:
 *     summary: List products with filtering and pagination
 *     tags: [Products]
 *     responses:
 *       200: { description: Product list returned }
 */
router.get('/', async (req, res) => {
  try {
    const {
      page = 1,
      limit = 12,
      category,
      search,
      sortBy = 'created_at',
      sortOrder = 'desc',
      minPrice,
      maxPrice,
      location,
      vendor_id
    } = req.query;

    const offset = (page - 1) * limit;

    let query = supabaseAdmin
      .from('products')
      .select(`
        *,
        vendor:vendors!inner(
          id,
          business_name,
          business_email,
          city,
          state,
          country,
          approved,
          verified
        )
      `, { count: 'exact' })
      .eq('status', 'active')
      .eq('vendor.approved', true)
      .eq('vendor.verified', true)
      .order(sortBy, { ascending: sortOrder === 'asc' })
      .range(offset, offset + limit - 1);

    // Apply filters
    if (category) {
      query = query.eq('category', category);
    }

    if (vendor_id) {
      query = query.eq('vendor_id', vendor_id);
    }

    if (search) {
      query = query.or(`name.ilike.%${search}%,description.ilike.%${search}%`);
    }

    if (minPrice) {
      query = query.gte('price', parseFloat(minPrice));
    }

    if (maxPrice) {
      query = query.lte('price', parseFloat(maxPrice));
    }

    if (location) {
      query = query.or(`vendor.city.ilike.%${location}%,vendor.state.ilike.%${location}%,vendor.country.ilike.%${location}%`);
    }

    const { data: products, error, count } = await query;

    if (error) {
      console.error('Error fetching products:', error);
      return res.status(500).json({
        success: false,
        error: {
          message: 'Failed to fetch products'
        }
      });
    }

    res.json({
      success: true,
      data: {
        products: products || [],
        pagination: {
          page: parseInt(page),
          limit: parseInt(limit),
          total: count || 0,
          totalPages: Math.ceil((count || 0) / limit)
        }
      }
    });

  } catch (error) {
    console.error('Get products error:', error);
    res.status(500).json({
      success: false,
      error: {
        message: 'Internal server error'
      }
    });
  }
});

/**
 * @route   GET /api/products/vendors
 * @desc    Get all approved and verified vendors
 * @access  Public
 */
router.get('/vendors', async (req, res) => {
  try {
    const page = toPositiveInt(req.query.page, 1);
    const limit = toPositiveInt(req.query.limit, 20, 100);
    const search = sanitizeSearch(req.query.search);
    const offset = (page - 1) * limit;

    let query = supabaseAdmin
      .from('vendors')
      .select(PUBLIC_VENDOR_COLUMNS, { count: 'exact' })
      .eq('approved', true)
      .eq('verified', true)
      .order('created_at', { ascending: false })
      .range(offset, offset + limit - 1);

    // Apply search filter
    if (search) {
      query = query.or(`business_name.ilike.%${search}%,description.ilike.%${search}%`);
    }

    const { data: vendors, error, count } = await query;

    if (error) {
      console.error('Error fetching vendors:', error);
      return res.status(500).json({
        success: false,
        error: {
          message: 'Failed to fetch vendors'
        }
      });
    }

    res.json({
      success: true,
      data: {
        vendors: vendors || [],
        pagination: {
          page,
          limit,
          total: count || 0,
          pages: Math.ceil((count || 0) / limit)
        }
      }
    });
  } catch (error) {
    console.error('Error in /vendors route:', error);
    res.status(500).json({
      success: false,
      error: {
        message: 'Internal server error'
      }
    });
  }
});

/**
 * @route   GET /api/products/vendors/:vendorId
 * @desc    Get vendor details by ID
 * @access  Public
 */
router.get('/vendors/:vendorId', async (req, res) => {
  try {
    const { vendorId } = req.params;

    const { data: vendor, error } = await supabaseAdmin
      .from('vendors')
      .select(PUBLIC_VENDOR_COLUMNS)
      .eq('id', vendorId)
      .eq('approved', true)
      .eq('verified', true)
      .single();

    if (error) {
      console.error('Error fetching vendor:', error);
      return res.status(404).json({
        success: false,
        error: {
          message: 'Vendor not found'
        }
      });
    }

    res.json({
      success: true,
      data: {
        vendor
      }
    });
  } catch (error) {
    console.error('Error in /vendors/:vendorId route:', error);
    res.status(500).json({
      success: false,
      error: {
        message: 'Internal server error'
      }
    });
  }
});

/**
 * @route   GET /api/products/featured
 * @desc    Get featured products
 * @access  Public
 */
router.get('/featured', async (req, res) => {
  try {
    const { limit = 12, location } = req.query;

    let query = supabaseAdmin
      .from('products')
      .select(`
        *,
        sizes,
        colors,
        vendor:vendors!inner(
          id,
          business_name,
          business_email,
          city,
          state,
          country,
          approved,
          verified
        )
      `)
      .eq('status', 'active')
      .eq('vendor.approved', true)
      .eq('vendor.verified', true)
      .order('created_at', { ascending: false })
      .limit(parseInt(limit));

    if (location) {
      query = query.or(`vendor.city.ilike.%${location}%,vendor.state.ilike.%${location}%,vendor.country.ilike.%${location}%`);
    }

    const { data: products, error } = await query;

    if (error) {
      console.error('Error fetching featured products:', error);
      return res.status(500).json({
        success: false,
        error: {
          message: 'Failed to fetch featured products'
        }
      });
    }

    res.json({
      success: true,
      data: {
        products: products || []
      }
    });

  } catch (error) {
    console.error('Get featured products error:', error);
    res.status(500).json({
      success: false,
      error: {
        message: 'Internal server error'
      }
    });
  }
});

/**
 * @route   GET /api/products/:productId
 * @desc    Get product by ID
 * @access  Public
 */
router.get('/:productId', async (req, res) => {
  try {
    const { productId } = req.params;

    // Check if user is authenticated and is the vendor
    let isVendorOwner = false;
    const authHeader = req.headers['authorization'];
    if (authHeader) {
      try {
        const jwt = require('jsonwebtoken');
        const token = authHeader.split(' ')[1];
        const decoded = jwt.verify(token, process.env.JWT_SECRET, { algorithms: ['HS256'] });

        if (decoded.role === 'vendor') {
          // Get product to check vendor_id
          const { data: productCheck } = await supabaseAdmin
            .from('products')
            .select('vendor_id')
            .eq('id', productId)
            .single();

          if (productCheck && productCheck.vendor_id === decoded.userId) {
            isVendorOwner = true;
          }
        }
      } catch (err) {
        // Not authenticated or invalid token - continue as public user
      }
    }

    let query = supabaseAdmin
      .from('products')
      .select(`
        *,
        vendor:vendors!inner(
          id,
          business_name,
          business_email,
          business_phone,
          business_website,
          city,
          state,
          country,
          approved,
          verified
        )
      `)
      .eq('id', productId);

    // If not vendor owner, apply public filters
    if (!isVendorOwner) {
      query = query
        .eq('status', 'active')
        .eq('vendor.approved', true)
        .eq('vendor.verified', true);
    }

    const { data: product, error } = await query.single();

    if (error || !product) {
      return res.status(404).json({
        success: false,
        error: {
          message: 'Product not found'
        }
      });
    }

    res.json({
      success: true,
      data: { product }
    });

  } catch (error) {
    console.error('Get product error:', error);
    res.status(500).json({
      success: false,
      error: {
        message: 'Internal server error'
      }
    });
  }
});

module.exports = router;
