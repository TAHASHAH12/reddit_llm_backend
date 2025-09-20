const express = require('express');
const router = express.Router();

// Import services with timeout handling
let redditService;
let openaiService;

try {
  redditService = require('../services/redditService');
  openaiService = require('../services/openaiService');
} catch (error) {
  console.error('Error importing services:', error.message);
}

// Timeout middleware
const timeoutHandler = (req, res, next) => {
  req.setTimeout(25000, () => {
    if (!res.headersSent) {
      res.status(408).json({
        error: 'Request timeout',
        message: 'The request took too long to process. Try reducing search limits or being more specific.'
      });
    }
  });
  next();
};

// Apply timeout to all routes
router.use(timeoutHandler);

const searchBrand = async (req, res) => {
  const startTime = Date.now();
  
  try {
    const { brandName, limit, timeFilter, subreddit, sortBy } = req.query;
    
    if (!brandName) {
      return res.status(400).json({ error: 'Brand name is required' });
    }

    if (!redditService || !redditService.isRedditAvailable()) {
      return res.status(503).json({ 
        error: 'Reddit API unavailable',
        message: 'Reddit service not available. Check server logs.',
        suggestion: 'Try again in a few minutes or contact support.'
      });
    }

    // Limit options for speed
    const options = {
      limit: Math.min(parseInt(limit) || 10, 20), // Max 20 for speed
      timeFilter: timeFilter || 'week',
      subreddit: subreddit || 'all',
      sortBy: sortBy || 'relevance'
    };

    console.log(`🔍 Brand search request: ${brandName} (${options.limit} posts)`);

    const redditData = await redditService.searchBrandMentions(brandName, options);
    
    const processingTime = Date.now() - startTime;
    console.log(`⏱️ Brand search completed in ${processingTime}ms`);
    
    res.json({
      success: true,
      data: redditData,
      metadata: {
        brandName,
        totalResults: redditData.length,
        searchOptions: options,
        processingTime: `${processingTime}ms`,
        timestamp: new Date().toISOString()
      }
    });
  } catch (error) {
    const processingTime = Date.now() - startTime;
    console.error(`❌ Brand search error after ${processingTime}ms:`, error.message);
    
    if (!res.headersSent) {
      let statusCode = 500;
      let message = error.message;
      
      if (error.message.includes('timed out')) {
        statusCode = 408;
        message = 'Search timed out. Try reducing the limit or being more specific.';
      } else if (error.message.includes('rate limit')) {
        statusCode = 429;
        message = 'Rate limited. Please wait a few minutes before trying again.';
      }
      
      res.status(statusCode).json({ 
        error: 'Brand search failed',
        message,
        processingTime: `${processingTime}ms`
      });
    }
  }
};

const analyzeBrandSentiment = async (req, res) => {
  const startTime = Date.now();
  
  try {
    const { brandName, limit, timeFilter, subreddit } = req.body;
    
    if (!brandName) {
      return res.status(400).json({ error: 'Brand name is required' });
    }

    if (!redditService || !redditService.isRedditAvailable()) {
      return res.status(503).json({ 
        error: 'Reddit API unavailable',
        message: 'Reddit service not available. Check server logs.'
      });
    }

    console.log(`🧠 Starting FAST sentiment analysis for: ${brandName}`);

    // Use smaller limits for speed
    const searchOptions = {
      limit: Math.min(parseInt(limit) || 10, 15), // Max 15 for speed
      timeFilter: timeFilter || 'week',
      subreddit: subreddit || 'all'
    };

    console.log(`⏱️ Phase 1: Getting Reddit data (${searchOptions.limit} posts max)...`);
    
    // Get Reddit data quickly (without comments initially)
    const redditData = await redditService.searchBrandMentions(brandName, searchOptions);

    if (redditData.length === 0) {
      return res.json({
        success: true,
        data: {
          redditData: [],
          sentimentResults: [],
          insights: {
            overallPerception: `No recent mentions found for "${brandName}" on Reddit.`,
            positiveThemes: [],
            negativeThemes: [],
            recommendations: ['Consider increasing brand visibility on Reddit'],
            trendingTopics: [],
            sentimentDistribution: { positive: 0, negative: 0, neutral: 1 }
          },
          summary: { totalPosts: 0, totalTextsAnalyzed: 0, avgConfidence: 0 }
        },
        metadata: {
          brandName,
          processingTime: `${Date.now() - startTime}ms`,
          phase: 'no-data'
        }
      });
    }

    console.log(`⏱️ Phase 2: Analyzing sentiment for ${redditData.length} posts...`);

    // Prepare texts for analysis (limit to prevent timeouts)
    const textsToAnalyze = [];
    redditData.forEach(post => {
      if (post.title && post.title.length > 10) {
        textsToAnalyze.push(post.title);
      }
      if (post.selftext && post.selftext.length > 20 && post.selftext.length < 1000) {
        textsToAnalyze.push(post.selftext.substring(0, 500)); // Truncate long texts
      }
    });

    // Limit texts to prevent timeout
    const limitedTexts = textsToAnalyze.slice(0, 10); // Max 10 texts
    console.log(`📊 Analyzing ${limitedTexts.length} text fragments...`);

    let sentimentResults = [];
    let insights = {};

    if (openaiService && limitedTexts.length > 0) {
      try {
        sentimentResults = await openaiService.batchAnalyzeSentiment(limitedTexts, brandName);
        console.log(`⏱️ Phase 3: Generating insights from ${sentimentResults.length} results...`);
        insights = await openaiService.generateInsights(sentimentResults, brandName);
      } catch (sentimentError) {
        console.warn('Sentiment analysis failed, using fallback:', sentimentError.message);
        insights = {
          overallPerception: `Found ${redditData.length} mentions of "${brandName}" on Reddit. Detailed analysis unavailable.`,
          positiveThemes: ['Brand visibility on Reddit'],
          negativeThemes: ['Analysis service unavailable'],
          recommendations: ['Detailed sentiment analysis timed out - try with fewer posts'],
          trendingTopics: ['Reddit discussions'],
          sentimentDistribution: { positive: 0.4, negative: 0.3, neutral: 0.3 }
        };
      }
    } else {
      insights = {
        overallPerception: `Found ${redditData.length} mentions of "${brandName}" on Reddit.`,
        positiveThemes: ['Brand has Reddit presence'],
        negativeThemes: ['Sentiment service unavailable'],
        recommendations: ['Configure OpenAI for detailed analysis'],
        trendingTopics: ['Reddit discussions'],
        sentimentDistribution: { positive: 0.4, negative: 0.3, neutral: 0.3 }
      };
    }

    const processingTime = Date.now() - startTime;
    console.log(`✅ Sentiment analysis completed in ${processingTime}ms`);

    if (!res.headersSent) {
      res.json({
        success: true,
        data: {
          redditData,
          sentimentResults,
          insights,
          summary: {
            totalPosts: redditData.length,
            totalTextsAnalyzed: sentimentResults.length,
            avgConfidence: sentimentResults.length > 0 ? 
              sentimentResults.reduce((acc, curr) => acc + (curr.confidence || 0), 0) / sentimentResults.length : 0
          }
        },
        metadata: {
          brandName,
          processingTime: `${processingTime}ms`,
          analysisTimestamp: new Date().toISOString(),
          limitations: [
            `Analyzed ${limitedTexts.length} text fragments (out of ${textsToAnalyze.length} available)`,
            'Long texts were truncated for speed',
            'Comments not included in this analysis'
          ]
        }
      });
    }
  } catch (error) {
    const processingTime = Date.now() - startTime;
    console.error(`❌ Sentiment analysis error after ${processingTime}ms:`, error.message);
    
    if (!res.headersSent) {
      let statusCode = 500;
      let message = error.message;
      
      if (error.message.includes('timed out')) {
        statusCode = 408;
        message = 'Analysis timed out. Try with a smaller limit or more specific search.';
      } else if (error.message.includes('rate limit')) {
        statusCode = 429;
        message = 'Rate limited. Please wait before trying again.';
      }
      
      res.status(statusCode).json({ 
        error: 'Sentiment analysis failed',
        message,
        processingTime: `${processingTime}ms`
      });
    }
  }
};

const searchKeywords = async (req, res) => {
  const startTime = Date.now();
  
  try {
    const { keywords, limit, timeFilter, subreddit, sortBy } = req.body;
    
    if (!keywords || !Array.isArray(keywords) || keywords.length === 0) {
      return res.status(400).json({ error: 'Keywords array is required' });
    }

    if (!redditService || !redditService.isRedditAvailable()) {
      return res.status(503).json({ 
        error: 'Reddit API unavailable',
        message: 'Reddit service not available. Check server logs.'
      });
    }

    const options = {
      limit: Math.min(parseInt(limit) || 10, 15), // Smaller limit
      timeFilter: timeFilter || 'week',
      subreddit: subreddit || 'all',
      sortBy: sortBy || 'relevance'
    };

    console.log(`🔍 Keyword search: [${keywords.join(', ')}] (${options.limit} posts max)`);

    const redditData = await redditService.searchByKeywords(keywords, options);
    
    const processingTime = Date.now() - startTime;
    
    res.json({
      success: true,
      data: redditData,
      metadata: {
        keywords,
        totalResults: redditData.length,
        searchOptions: options,
        processingTime: `${processingTime}ms`,
        timestamp: new Date().toISOString()
      }
    });
  } catch (error) {
    const processingTime = Date.now() - startTime;
    console.error(`❌ Keyword search error after ${processingTime}ms:`, error.message);
    
    if (!res.headersSent) {
      res.status(500).json({ 
        error: 'Keywords search failed',
        message: error.message,
        processingTime: `${processingTime}ms`
      });
    }
  }
};

const getSubredditPosts = async (req, res) => {
  const startTime = Date.now();
  
  try {
    const { subredditName } = req.params;
    const { limit, sortBy } = req.query;
    
    if (!subredditName) {
      return res.status(400).json({ error: 'Subreddit name is required' });
    }

    if (!redditService || !redditService.isRedditAvailable()) {
      return res.status(503).json({ 
        error: 'Reddit API unavailable',
        message: 'Reddit service not available. Check server logs.'
      });
    }

    const options = {
      limit: Math.min(parseInt(limit) || 10, 20), // Smaller limit
      sortBy: sortBy || 'hot'
    };

    console.log(`📊 Subreddit request: r/${subredditName} (${options.limit} posts)`);

    const posts = await redditService.getSubredditData(subredditName, options);
    
    const processingTime = Date.now() - startTime;
    
    res.json({
      success: true,
      data: posts,
      metadata: {
        subreddit: subredditName,
        totalResults: posts.length,
        searchOptions: options,
        processingTime: `${processingTime}ms`,
        timestamp: new Date().toISOString()
      }
    });
  } catch (error) {
    const processingTime = Date.now() - startTime;
    console.error(`❌ Subreddit error after ${processingTime}ms:`, error.message);
    
    if (!res.headersSent) {
      res.status(500).json({ 
        error: 'Failed to fetch subreddit posts',
        message: error.message,
        processingTime: `${processingTime}ms`
      });
    }
  }
};

// Define routes
router.get('/search/brand', searchBrand);
router.post('/search/keywords', searchKeywords);
router.get('/subreddit/:subredditName', getSubredditPosts);
router.post('/analyze/sentiment', analyzeBrandSentiment);

module.exports = router;
