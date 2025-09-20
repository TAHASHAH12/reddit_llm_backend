const OpenAI = require('openai');

class OpenAIService {
  constructor() {
    this.openai = null;
    this.requestTimeout = 15000; // 15 second timeout
    this.initializeOpenAI();
  }

  initializeOpenAI() {
    try {
      if (!process.env.OPENAI_API_KEY) {
        console.error('❌ OpenAI API key not found');
        return;
      }

      this.openai = new OpenAI({
        apiKey: process.env.OPENAI_API_KEY,
        timeout: this.requestTimeout,
        maxRetries: 2
      });
      
      console.log('✅ OpenAI service initialized with timeout settings');
    } catch (error) {
      console.error('❌ OpenAI service initialization failed:', error.message);
      this.openai = null;
    }
  }

  isAvailable() {
    return this.openai !== null;
  }

  // Helper method to add timeout to promises
  timeoutPromise(promise, timeoutMs) {
    return Promise.race([
      promise,
      new Promise((_, reject) => 
        setTimeout(() => reject(new Error(`OpenAI request timed out after ${timeoutMs}ms`)), timeoutMs)
      )
    ]);
  }

  async analyzeSentiment(text, brandName) {
    try {
      if (!this.isAvailable()) {
        return this.basicSentimentFallback(text);
      }

      // Skip very long texts to avoid timeouts
      if (text.length > 2000) {
        text = text.substring(0, 2000) + '...';
      }

      const prompt = `Analyze sentiment for "${brandName}" in this text (respond with JSON only):

"${text}"

JSON format:
{
  "sentiment": "Positive/Negative/Neutral",
  "confidence": 75,
  "keyPhrases": ["phrase1", "phrase2"],
  "explanation": "Brief reason"
}`;

      const requestPromise = this.openai.chat.completions.create({
        model: 'gpt-3.5-turbo',
        messages: [
          {
            role: 'system',
            content: 'You are a sentiment analyzer. Respond only with valid JSON.'
          },
          {
            role: 'user',
            content: prompt
          }
        ],
        max_tokens: 200, // Reduced for speed
        temperature: 0.1
      });

      const response = await this.timeoutPromise(requestPromise, 12000);
      let responseText = response.choices[0].message.content.trim();
      
      responseText = this.cleanJsonResponse(responseText);

      try {
        const result = JSON.parse(responseText);
        if (this.validateSentimentResult(result)) {
          return result;
        }
      } catch (parseError) {
        console.warn('OpenAI JSON parse failed, using fallback');
      }

      return this.basicSentimentFallback(text);

    } catch (error) {
      if (error.message.includes('timed out')) {
        console.warn('OpenAI request timed out, using fallback');
      } else {
        console.warn('OpenAI error:', error.message);
      }
      return this.basicSentimentFallback(text);
    }
  }

  async batchAnalyzeSentiment(texts, brandName) {
    try {
      if (!this.isAvailable()) {
        return texts.map(text => this.basicSentimentFallback(text));
      }

      const results = [];
      const batchSize = 3; // Smaller batches
      const maxTexts = Math.min(texts.length, 12); // Hard limit to prevent timeouts
      
      console.log(`🧠 Analyzing ${maxTexts} texts in batches of ${batchSize}...`);
      
      for (let i = 0; i < maxTexts; i += batchSize) {
        const batch = texts.slice(i, Math.min(i + batchSize, maxTexts));
        
        console.log(`   Processing batch ${Math.floor(i/batchSize) + 1}/${Math.ceil(maxTexts/batchSize)}...`);
        
        const batchPromises = batch.map(async (text, index) => {
          // Small delay between requests in the same batch
          await new Promise(resolve => setTimeout(resolve, index * 300));
          return await this.analyzeSentiment(text, brandName);
        });
        
        try {
          const batchResults = await Promise.allSettled(batchPromises);
          
          // Extract successful results, use fallback for failed ones
          const processedResults = batchResults.map((result, index) => {
            if (result.status === 'fulfilled') {
              return result.value;
            } else {
              console.warn(`Batch item ${i + index} failed:`, result.reason?.message);
              return this.basicSentimentFallback(batch[index]);
            }
          });
          
          results.push(...processedResults);
        } catch (batchError) {
          console.warn(`Batch ${Math.floor(i/batchSize) + 1} failed:`, batchError.message);
          // Use fallback for the entire batch
          results.push(...batch.map(text => this.basicSentimentFallback(text)));
        }
        
        // Longer delay between batches
        if (i + batchSize < maxTexts) {
          await new Promise(resolve => setTimeout(resolve, 800));
        }
      }
      
      console.log(`✅ Completed sentiment analysis: ${results.length} results`);
      return results;
      
    } catch (error) {
      console.error('Batch analysis failed:', error.message);
      return texts.map(text => this.basicSentimentFallback(text));
    }
  }

  async generateInsights(sentimentData, brandName) {
    try {
      if (!this.isAvailable() || sentimentData.length === 0) {
        return this.fallbackInsights(sentimentData, brandName);
      }

      // Limit data to avoid timeouts
      const limitedData = sentimentData.slice(0, 15);
      
      const positive = limitedData.filter(s => s.sentiment === 'Positive').length;
      const negative = limitedData.filter(s => s.sentiment === 'Negative').length;
      const neutral = limitedData.filter(s => s.sentiment === 'Neutral').length;
      const total = limitedData.length;

      const prompt = `Generate insights for "${brandName}" from ${total} results:
- ${positive} Positive (${(positive/total*100).toFixed(1)}%)
- ${negative} Negative (${(negative/total*100).toFixed(1)}%)
- ${neutral} Neutral (${(neutral/total*100).toFixed(1)}%)

JSON format:
{
  "overallPerception": "brief summary",
  "positiveThemes": ["theme1", "theme2"],
  "negativeThemes": ["theme1", "theme2"],
  "recommendations": ["rec1", "rec2"],
  "trendingTopics": ["topic1", "topic2"],
  "sentimentDistribution": {
    "positive": ${positive/total},
    "negative": ${negative/total},
    "neutral": ${neutral/total}
  }
}`;

      const requestPromise = this.openai.chat.completions.create({
        model: 'gpt-3.5-turbo',
        messages: [
          { role: 'system', content: 'You are a brand analyst. Respond only with valid JSON.' },
          { role: 'user', content: prompt }
        ],
        max_tokens: 350,
        temperature: 0.2
      });

      const response = await this.timeoutPromise(requestPromise, 12000);
      let responseText = response.choices[0].message.content.trim();
      responseText = this.cleanJsonResponse(responseText);

      try {
        const insights = JSON.parse(responseText);
        if (this.validateInsightsResult(insights)) {
          return insights;
        }
      } catch (parseError) {
        console.warn('Insights JSON parse failed, using fallback');
      }

      return this.fallbackInsights(limitedData, brandName);

    } catch (error) {
      if (error.message.includes('timed out')) {
        console.warn('Insights generation timed out, using fallback');
      } else {
        console.warn('Insights generation error:', error.message);
      }
      return this.fallbackInsights(sentimentData, brandName);
    }
  }

  cleanJsonResponse(responseText) {
    responseText = responseText.replace(/``````\s*$/g, '');
    const firstBrace = responseText.indexOf('{');
    if (firstBrace > 0) {
      responseText = responseText.substring(firstBrace);
    }
    const lastBrace = responseText.lastIndexOf('}');
    if (lastBrace !== -1 && lastBrace < responseText.length - 1) {
      responseText = responseText.substring(0, lastBrace + 1);
    }
    return responseText.trim();
  }

  validateSentimentResult(result) {
    return (
      result &&
      typeof result === 'object' &&
      ['Positive', 'Negative', 'Neutral'].includes(result.sentiment) &&
      typeof result.confidence === 'number' &&
      result.confidence >= 0 &&
      result.confidence <= 100
    );
  }

  validateInsightsResult(insights) {
    return (
      insights &&
      typeof insights === 'object' &&
      typeof insights.overallPerception === 'string' &&
      Array.isArray(insights.positiveThemes) &&
      Array.isArray(insights.negativeThemes) &&
      Array.isArray(insights.recommendations) &&
      insights.sentimentDistribution
    );
  }

  basicSentimentFallback(text) {
    const positiveWords = ['good', 'great', 'excellent', 'amazing', 'love', 'awesome', 'fantastic', 'perfect'];
    const negativeWords = ['bad', 'terrible', 'awful', 'hate', 'horrible', 'worst', 'disappointing', 'poor'];
    
    const textLower = text.toLowerCase();
    const positiveCount = positiveWords.filter(word => textLower.includes(word)).length;
    const negativeCount = negativeWords.filter(word => textLower.includes(word)).length;
    
    let sentiment = 'Neutral';
    let confidence = 60;
    
    if (positiveCount > negativeCount) {
      sentiment = 'Positive';
      confidence = Math.min(60 + (positiveCount * 10), 85);
    } else if (negativeCount > positiveCount) {
      sentiment = 'Negative';
      confidence = Math.min(60 + (negativeCount * 10), 85);
    }
    
    return {
      sentiment,
      confidence,
      keyPhrases: [],
      explanation: 'Keyword-based analysis (OpenAI unavailable)'
    };
  }

  fallbackInsights(sentimentData, brandName) {
    const positive = sentimentData.filter(s => s.sentiment === 'Positive').length;
    const negative = sentimentData.filter(s => s.sentiment === 'Negative').length;
    const neutral = sentimentData.filter(s => s.sentiment === 'Neutral').length;
    const total = sentimentData.length;

    let overallPerception = `Analysis of ${total} mentions shows `;
    if (positive > negative && positive > neutral) {
      overallPerception += `predominantly positive sentiment for ${brandName}.`;
    } else if (negative > positive && negative > neutral) {
      overallPerception += `predominantly negative sentiment for ${brandName}.`;
    } else {
      overallPerception += `mixed sentiment for ${brandName}.`;
    }

    return {
      overallPerception,
      positiveThemes: positive > 0 ? ['Customer satisfaction', 'Quality products'] : [],
      negativeThemes: negative > 0 ? ['Customer complaints', 'Service issues'] : [],
      recommendations: [
        'Monitor sentiment trends',
        'Address negative feedback',
        'Leverage positive mentions'
      ],
      trendingTopics: [`${brandName} discussions`, 'Customer feedback'],
      sentimentDistribution: {
        positive: total > 0 ? positive / total : 0,
        negative: total > 0 ? negative / total : 0,
        neutral: total > 0 ? neutral / total : 1
      }
    };
  }
}

module.exports = new OpenAIService();
