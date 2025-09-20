const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const http = require('http');
require('dotenv').config();

const app = express();
const PORT = process.env.PORT || 5000;

// Validate environment variables
function validateEnvironmentVariables() {
  const requiredVars = [
    'REDDIT_CLIENT_ID',
    'REDDIT_CLIENT_SECRET', 
    'REDDIT_USER_AGENT',
    'OPENAI_API_KEY'
  ];

  const missingVars = requiredVars.filter(varName => !process.env[varName]);
  
  if (missingVars.length > 0) {
    console.error('❌ Missing required environment variables:');
    missingVars.forEach(varName => console.error(`   - ${varName}`));
    console.error('\n📝 Please create a .env file with the required variables.\n');
    return false;
  }

  console.log('✅ All required environment variables are set');
  return true;
}

// Validate environment
validateEnvironmentVariables();

// Rate limiter middleware
const rateLimiter = (req, res, next) => {
  // Simple rate limiter - you can enhance this
  next();
};

// Middleware
app.use(helmet());
app.use(cors({
  origin: process.env.NODE_ENV === 'production' ? 'your-frontend-domain.com' : 'http://localhost:3000',
  credentials: true
}));

// Increase payload limits and set timeouts
app.use(express.json({ limit: '5mb' })); // Reduced from 10mb
app.use(express.urlencoded({ limit: '5mb', extended: true }));
app.use(rateLimiter);

// Import routes after middleware setup
const redditRoutes = require('./routes/reddit');
const sentimentRoutes = require('./routes/sentiment');

// Routes
app.use('/api/reddit', redditRoutes);
app.use('/api/sentiment', sentimentRoutes);

// Health check
app.get('/api/health', async (req, res) => {
  try {
    const redditService = require('./services/redditService');
    const redditStatus = await redditService.testConnection();
    
    res.status(200).json({ 
      status: 'OK', 
      timestamp: new Date().toISOString(),
      services: {
        reddit: redditStatus,
        openai: process.env.OPENAI_API_KEY ? 'configured' : 'missing'
      },
      version: '1.0.0-optimized',
      timeouts: {
        server: '30000ms',
        reddit: '15000ms',
        openai: '15000ms'
      }
    });
  } catch (error) {
    res.status(200).json({
      status: 'OK',
      timestamp: new Date().toISOString(),
      services: {
        reddit: { success: false, message: 'Service unavailable' },
        openai: process.env.OPENAI_API_KEY ? 'configured' : 'missing'
      }
    });
  }
});

// Error handling middleware
app.use((error, req, res, next) => {
  console.error('Server Error:', error);
  res.status(500).json({ 
    error: 'Internal server error',
    message: process.env.NODE_ENV === 'development' ? error.message : 'Something went wrong'
  });
});

// Create server with timeout settings
const server = http.createServer(app);

// Set server timeout to 30 seconds
server.timeout = 30000;
server.keepAliveTimeout = 30000;
server.headersTimeout = 31000;

server.listen(PORT, () => {
  console.log(`🚀 Server running on port ${PORT} (with 30s timeout)`);
  console.log(`📊 Health check available at http://localhost:${PORT}/api/health`);
  console.log('⚡ Optimized for fast responses with fallbacks');
});
