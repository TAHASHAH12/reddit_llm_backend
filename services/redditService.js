const snoowrap = require('snoowrap');

class RedditService {
  constructor() {
    this.reddit = null;
    this.initialized = false;
    this.requestTimeout = 10000; // 10 second timeout
    this.initializeReddit();
  }

  async initializeReddit() {
    try {
      const requiredFields = [
        'REDDIT_CLIENT_ID',
        'REDDIT_CLIENT_SECRET', 
        'REDDIT_USER_AGENT',
        'REDDIT_USERNAME',
        'REDDIT_PASSWORD'
      ];

      const missingFields = requiredFields.filter(field => !process.env[field]);
      
      if (missingFields.length > 0) {
        console.error('❌ Missing Reddit credentials:', missingFields);
        this.initialized = false;
        return;
      }

      console.log('🔄 Initializing Reddit API (with timeouts)...');
      
      // Create snoowrap with timeout settings
      this.reddit = new snoowrap({
        userAgent: process.env.REDDIT_USER_AGENT,
        clientId: process.env.REDDIT_CLIENT_ID,
        clientSecret: process.env.REDDIT_CLIENT_SECRET,
        username: process.env.REDDIT_USERNAME,
        password: process.env.REDDIT_PASSWORD,
        requestTimeout: this.requestTimeout,
        continueAfterRatelimitError: true,
        retryErrorCodes: [502, 503, 504, 522],
        maxRetryAttempts: 2
      });

      console.log('✅ Reddit instance created, testing connection...');
      
      // Quick connection test with timeout
      await this.timeoutPromise(this.testConnectionInternal(), 8000);
      
      console.log('✅ Reddit API ready!');
      this.initialized = true;
      
    } catch (error) {
      console.error('❌ Reddit init failed:', error.message);
      this.reddit = null;
      this.initialized = false;
    }
  }

  // Helper method to add timeout to any promise
  timeoutPromise(promise, timeoutMs) {
    return Promise.race([
      promise,
      new Promise((_, reject) => 
        setTimeout(() => reject(new Error(`Operation timed out after ${timeoutMs}ms`)), timeoutMs)
      )
    ]);
  }

  async testConnectionInternal() {
    const testSubreddit = this.reddit.getSubreddit('test');
    const testPosts = await testSubreddit.getHot({ limit: 1 });
    
    if (!testPosts || testPosts.length === 0) {
      throw new Error('Test connection failed');
    }
  }

  isRedditAvailable() {
    return this.reddit !== null && this.initialized;
  }

  async searchBrandMentions(brandName, options = {}) {
    try {
      if (!this.isRedditAvailable()) {
        throw new Error('Reddit API not available. Check server logs.');
      }

      const {
        limit = 15, // Reduced default limit
        timeFilter = 'week',
        subreddit = 'all',
        sortBy = 'relevance'
      } = options;

      // Clean search query
      const cleanBrandName = brandName.trim().replace(/[^a-zA-Z0-9\s-_]/g, '');
      const searchQuery = cleanBrandName;
      
      console.log(`🔍 Searching Reddit: "${searchQuery}" (limit: ${limit})`);

      const searchOptions = {
        query: searchQuery,
        limit: Math.min(limit, 25), // Hard cap at 25
        time: timeFilter,
        sort: sortBy
      };

      if (subreddit && subreddit !== 'all') {
        searchOptions.subreddit = subreddit;
      }

      // Search with timeout
      let submissions;
      try {
        submissions = await this.timeoutPromise(
          this.reddit.search(searchOptions), 
          15000 // 15 second timeout for search
        );
        console.log(`📊 Found ${submissions?.length || 0} posts`);
      } catch (searchError) {
        if (searchError.message.includes('timed out')) {
          throw new Error('Reddit search timed out. Try reducing the limit or searching in a specific subreddit.');
        }
        throw new Error(`Reddit search failed: ${searchError.message}`);
      }

      if (!submissions || submissions.length === 0) {
        console.log('⚠️ No submissions found');
        return [];
      }

      // Process submissions quickly (no comments for speed)
      const results = [];
      const maxToProcess = Math.min(submissions.length, limit);
      
      console.log(`🔄 Processing ${maxToProcess} posts (fast mode)...`);
      
      for (let i = 0; i < maxToProcess; i++) {
        try {
          const submission = submissions[i];
          
          const result = {
            id: submission.id || `post_${i}`,
            title: submission.title || 'No title',
            selftext: submission.selftext || '',
            score: submission.score || 0,
            upvoteRatio: submission.upvote_ratio || 0.5,
            numComments: submission.num_comments || 0,
            author: submission.author ? submission.author.name : '[deleted]',
            subreddit: submission.subreddit ? submission.subreddit.display_name : 'unknown',
            created: submission.created_utc ? new Date(submission.created_utc * 1000) : new Date(),
            url: submission.url || '',
            permalink: submission.permalink ? `https://reddit.com${submission.permalink}` : '',
            comments: [] // Skip comments for speed - will be fetched separately if needed
          };

          results.push(result);
          
        } catch (submissionError) {
          console.error(`❌ Error processing submission ${i + 1}:`, submissionError.message);
          continue;
        }
      }

      console.log(`✅ Processed ${results.length} posts in fast mode`);
      return results;

    } catch (error) {
      console.error('❌ Brand search error:', error.message);
      throw error;
    }
  }

  async searchByKeywords(keywords, options = {}) {
    try {
      if (!keywords || !Array.isArray(keywords) || keywords.length === 0) {
        throw new Error('Keywords must be a non-empty array');
      }

      const searchQuery = keywords.join(' OR ');
      console.log(`🔍 Keyword search: "${searchQuery}"`);
      
      return await this.searchBrandMentions(searchQuery, options);
      
    } catch (error) {
      throw new Error(`Keyword search failed: ${error.message}`);
    }
  }

  async getSubredditData(subredditName, options = {}) {
    try {
      if (!this.isRedditAvailable()) {
        throw new Error('Reddit API not available');
      }

      const { limit = 15, sortBy = 'hot' } = options; // Reduced default
      console.log(`📊 Fetching ${limit} posts from r/${subredditName}`);
      
      const subreddit = this.reddit.getSubreddit(subredditName);
      let posts;
      
      const requestLimit = Math.min(limit, 25); // Hard cap
      
      try {
        const fetchPromise = (() => {
          switch (sortBy.toLowerCase()) {
            case 'new': return subreddit.getNew({ limit: requestLimit });
            case 'top': return subreddit.getTop({ limit: requestLimit, time: 'week' });
            case 'rising': return subreddit.getRising({ limit: requestLimit });
            default: return subreddit.getHot({ limit: requestLimit });
          }
        })();

        posts = await this.timeoutPromise(fetchPromise, 10000);
      } catch (subredditError) {
        if (subredditError.message.includes('timed out')) {
          throw new Error(`Fetching r/${subredditName} timed out. Try reducing the limit.`);
        }
        throw new Error(`Failed to fetch r/${subredditName}: ${subredditError.message}`);
      }

      if (!posts || posts.length === 0) {
        return [];
      }

      const results = posts.map((post, index) => ({
        id: post.id || `post_${index}`,
        title: post.title || 'No title',
        selftext: post.selftext || '',
        score: post.score || 0,
        upvoteRatio: post.upvote_ratio || 0.5,
        numComments: post.num_comments || 0,
        author: post.author ? post.author.name : '[deleted]',
        subreddit: post.subreddit ? post.subreddit.display_name : subredditName,
        created: post.created_utc ? new Date(post.created_utc * 1000) : new Date(),
        url: post.url || '',
        permalink: post.permalink ? `https://reddit.com${post.permalink}` : ''
      }));

      console.log(`✅ Fetched ${results.length} posts from r/${subredditName}`);
      return results;
      
    } catch (error) {
      throw error;
    }
  }

  async testConnection() {
    try {
      if (!this.reddit) {
        return { success: false, message: 'Reddit client not initialized' };
      }

      console.log('🧪 Testing Reddit connection...');
      
      const testSubreddit = this.reddit.getSubreddit('announcements');
      const posts = await this.timeoutPromise(
        testSubreddit.getHot({ limit: 1 }), 
        8000
      );
      
      if (posts && posts.length > 0) {
        return { 
          success: true, 
          message: 'Reddit API connection successful',
          testData: {
            postTitle: posts[0].title?.substring(0, 50) + '...',
            authMethod: 'username/password'
          }
        };
      } else {
        return { success: false, message: 'No posts returned' };
      }
      
    } catch (error) {
      let errorMessage = 'Connection test failed';
      if (error.message.includes('timed out')) {
        errorMessage = 'Connection test timed out';
      } else if (error.message.includes('401')) {
        errorMessage = 'Authentication failed - check credentials';
      }
      
      return { success: false, message: errorMessage };
    }
  }

  getApiInfo() {
    return {
      available: this.isRedditAvailable(),
      initialized: this.initialized,
      authMethod: this.reddit ? 'Username/Password' : 'None',
      status: this.initialized ? 'Connected' : 'Disconnected',
      timeouts: {
        requestTimeout: `${this.requestTimeout}ms`,
        searchTimeout: '15000ms',
        connectionTest: '8000ms'
      }
    };
  }
}

module.exports = new RedditService();
