const express = require('express');
const router = express.Router();

// Import OpenAI service
let openaiService;

try {
  openaiService = require('../services/openaiService');
} catch (error) {
  console.error('Error importing OpenAI service:', error.message);
}

// Add timestamp middleware
const addTimestamp = (req, res, next) => {
  req.startTime = Date.now();
  next();
};

router.use(addTimestamp);

// Sentiment analysis functions
const analyzeSingleText = async (req, res) => {
  try {
    const { text, brandName } = req.body;
    
    if (!text || !brandName) {
      return res.status(400).json({ 
        error: 'Missing required fields',
        message: 'Both text and brandName are required' 
      });
    }

    if (text.length > 5000) {
      return res.status(400).json({ 
        error: 'Text too long',
        message: 'Text must be less than 5000 characters' 
      });
    }

    if (!openaiService) {
      return res.status(503).json({
        error: 'OpenAI service unavailable',
        message: 'OpenAI service is not properly initialized'
      });
    }

    const result = await openaiService.analyzeSentiment(text, brandName);
    
    res.json({
      success: true,
      data: {
        sentiment: result,
        metadata: {
          brandName,
          textLength: text.length,
          timestamp: new Date().toISOString(),
          processingTime: Date.now() - req.startTime
        }
      }
    });
  } catch (error) {
    console.error('Single sentiment analysis error:', error);
    res.status(500).json({ 
      error: 'Failed to analyze sentiment',
      message: error.message,
      code: 'SENTIMENT_ANALYSIS_FAILED'
    });
  }
};

const analyzeBatchTexts = async (req, res) => {
  try {
    const { texts, brandName, options = {} } = req.body;
    
    if (!texts || !Array.isArray(texts) || !brandName) {
      return res.status(400).json({ 
        error: 'Invalid request data',
        message: 'texts array and brandName are required' 
      });
    }

    if (texts.length === 0) {
      return res.status(400).json({ 
        error: 'Empty texts array',
        message: 'At least one text is required for batch analysis' 
      });
    }

    if (texts.length > 100) {
      return res.status(400).json({ 
        error: 'Too many texts',
        message: 'Maximum 100 texts allowed per batch' 
      });
    }

    if (!openaiService) {
      return res.status(503).json({
        error: 'OpenAI service unavailable',
        message: 'OpenAI service is not properly initialized'
      });
    }

    // Filter out empty or invalid texts
    const validTexts = texts.filter(text => 
      text && 
      typeof text === 'string' && 
      text.trim().length > 0 && 
      text.length <= 5000
    );

    if (validTexts.length === 0) {
      return res.status(400).json({ 
        error: 'No valid texts found',
        message: 'All provided texts are either empty, too long, or invalid' 
      });
    }

    const results = await openaiService.batchAnalyzeSentiment(validTexts, brandName);
    
    // Calculate aggregate statistics
    const sentimentCounts = {
      positive: results.filter(r => r.sentiment === 'Positive').length,
      negative: results.filter(r => r.sentiment === 'Negative').length,
      neutral: results.filter(r => r.sentiment === 'Neutral').length
    };

    const avgConfidence = results.reduce((acc, curr) => acc + curr.confidence, 0) / results.length;

    const aggregateStats = {
      total: results.length,
      sentimentDistribution: {
        positive: sentimentCounts.positive / results.length,
        negative: sentimentCounts.negative / results.length,
        neutral: sentimentCounts.neutral / results.length
      },
      averageConfidence: parseFloat(avgConfidence.toFixed(2)),
      highConfidenceResults: results.filter(r => r.confidence >= 80).length,
      lowConfidenceResults: results.filter(r => r.confidence < 60).length
    };

    res.json({
      success: true,
      data: {
        results,
        aggregateStats,
        metadata: {
          brandName,
          totalTextsProvided: texts.length,
          validTextsAnalyzed: validTexts.length,
          filteredOut: texts.length - validTexts.length,
          timestamp: new Date().toISOString(),
          processingTime: Date.now() - req.startTime,
          options
        }
      }
    });
  } catch (error) {
    console.error('Batch sentiment analysis error:', error);
    res.status(500).json({ 
      error: 'Failed to analyze sentiments',
      message: error.message,
      code: 'BATCH_SENTIMENT_ANALYSIS_FAILED'
    });
  }
};

const generateInsights = async (req, res) => {
  try {
    const { sentimentData, brandName, options = {} } = req.body;
    
    if (!sentimentData || !Array.isArray(sentimentData) || !brandName) {
      return res.status(400).json({ 
        error: 'Invalid request data',
        message: 'sentimentData array and brandName are required' 
      });
    }

    if (sentimentData.length === 0) {
      return res.status(400).json({ 
        error: 'Empty sentiment data',
        message: 'At least one sentiment result is required' 
      });
    }

    if (!openaiService) {
      return res.status(503).json({
        error: 'OpenAI service unavailable',
        message: 'OpenAI service is not properly initialized'
      });
    }

    // Validate sentiment data structure
    const isValidSentimentData = sentimentData.every(item => 
      item && 
      typeof item === 'object' && 
      item.sentiment && 
      typeof item.confidence === 'number'
    );

    if (!isValidSentimentData) {
      return res.status(400).json({ 
        error: 'Invalid sentiment data structure',
        message: 'Each sentiment data item must have sentiment and confidence properties' 
      });
    }

    const insights = await openaiService.generateInsights(sentimentData, brandName);
    
    res.json({
      success: true,
      data: {
        insights,
        metadata: {
          brandName,
          dataPointsAnalyzed: sentimentData.length,
          timestamp: new Date().toISOString(),
          processingTime: Date.now() - req.startTime,
          options
        }
      }
    });
  } catch (error) {
    console.error('Insights generation error:', error);
    res.status(500).json({ 
      error: 'Failed to generate insights',
      message: error.message,
      code: 'INSIGHTS_GENERATION_FAILED'
    });
  }
};

// Define routes
router.post('/analyze', analyzeSingleText);
router.post('/batch', analyzeBatchTexts);
router.post('/insights', generateInsights);

module.exports = router;
