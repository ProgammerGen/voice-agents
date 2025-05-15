# Development commit 0
import aiohttp
import logging
import json
import os
import re
from abc import ABC, abstractmethod
from typing import Dict, Optional

logger = logging.getLogger(__name__)

class BasePlannerWrapper(ABC):
    """Base class for all planner wrappers"""
    
    @abstractmethod
    async def generate_action_plan(self, query: str) -> dict:
        pass
    
    @abstractmethod
    def update_api_key(self, api_key: str):
        pass
    
    @abstractmethod
    def get_model_name(self) -> str:
        """Return the model name being used by this wrapper"""
        pass

class TavilyWrapper(BasePlannerWrapper):
    """Client for interacting with Tavily API"""
    
    def __init__(self, api_key: Optional[str] = None):
        # Prioritize passed api_key over environment variable
        self.api_key = api_key or os.getenv('TAVILY_API_KEY', '')
        self.base_url = "https://api.tavily.com/search"
        self.model_name = "tavily-search"
    
    def get_model_name(self) -> str:
        return self.model_name
    
    def update_api_key(self, api_key: str):
        self.api_key = api_key
        
    async def generate_action_plan(self, query: str) -> dict:
        if not self.api_key:
            return {
                "status": "error",
                "answer": "Tavily API key not configured",
                "source": "tavily"
            }
            
        try:
            headers = {
                "Content-Type": "application/json",
                "Authorization": f"Bearer {self.api_key}"
            }
            
            async with aiohttp.ClientSession() as session:
                async with session.post(
                    self.base_url,
                    headers=headers,
                    json={
                        "query": query,
                        "search_depth": "advanced",
                        "include_answer": True,
                        "max_results": 5
                    }
                ) as response:
                    if response.status != 200:
                        error_text = await response.text()
                        logger.error(f"Tavily API error: {error_text}")
                        return {
                            "status": "error",
                            "answer": f"Tavily API error: {error_text}",
                            "source": "tavily"
                        }
                    
                    result = await response.json()
                    return {
                        "status": "success",
                        "answer": result.get('answer', ''),
                        "source": "tavily"
                    }
                    
        except Exception as e:
            logger.error(f"Error generating action plan with Tavily: {e}", exc_info=True)
            return {
                "status": "error",
                "answer": f"Failed to generate action plan: {str(e)}",
                "source": "tavily"
            }

class PerplexityWrapper(BasePlannerWrapper):
    """Client for interacting with Perplexity API"""
    
    MODELS = {
        'default': 'sonar-pro',
        'fast': 'sonar',
        'smart': 'sonar-reasoning-pro'
    }
    
    def __init__(self, api_key: Optional[str] = None, model_type: str = 'default'):
        # Prioritize passed api_key over environment variable
        self.api_key = api_key or os.getenv('PERPLEXITY_API_KEY', '')
        self.base_url = "https://api.perplexity.ai/chat/completions"
        # Use passed model_type or default, environment variable as last resort
        self.model = self.MODELS.get(
            model_type, 
            os.getenv('PERPLEXITY_MODEL', self.MODELS['fast'])
        )
    
    def get_model_name(self) -> str:
        return self.model
    
    def update_api_key(self, api_key: str):
        self.api_key = api_key
        
    def set_model(self, model_type: str):
        """Set model based on type (default, fast, smart, chat) or direct model name"""
        self.model = self.MODELS.get(model_type, model_type)
        
    async def generate_action_plan(self, query: str) -> dict:
        if not self.api_key:
            return {
                "status": "error",
                "answer": "Perplexity API key not configured",
                "source": "perplexity"
            }
            
        try:
            headers = {
                "Authorization": f"Bearer {self.api_key}",
                "Content-Type": "application/json"
            }
            
            async with aiohttp.ClientSession() as session:
                async with session.post(
                    self.base_url,
                    headers=headers,
                    json={
                        "model": self.model,
                        "messages": [
                            {
                                "role": "system",
                                "content": "Convert the user's request into clear, numbered steps. If the user's request is to do some sort of action, don't worry about doing the action. Just provide the steps on how you would do the action as normal."
                            },
                            {
                                "role": "user",
                                "content": query
                            }
                        ]
                    }
                ) as response:
                    if response.status != 200:
                        error_text = await response.text()
                        logger.error(f"Perplexity API error: {error_text}")
                        return {
                            "status": "error",
                            "answer": f"Perplexity API error: {error_text}",
                            "source": "perplexity"
                        }
                    
                    result = await response.json()
                    return {
                        "status": "success",
                        "answer": result['choices'][0]['message']['content'],
                        "source": "perplexity"
                    }
                    
        except Exception as e:
            logger.error(f"Error generating action plan with Perplexity: {e}", exc_info=True)
            return {
                "status": "error",
                "answer": f"Failed to generate action plan: {str(e)}",
                "source": "perplexity"
            }

class OllamaWrapper(BasePlannerWrapper):
    """Client for interacting with local Ollama server"""
    
    MODELS = {
        'default': 'deepseek-r1:8b',
        'fast': 'deepseek-r1:8b',
        'smart': 'deepseek-r1:8b',
        'code': 'deepseek-r1:8b'
    }
    
    def __init__(self, base_url: Optional[str] = None, model_type: str = 'default'):
        # Prioritize passed base_url over environment variable
        self.base_url = base_url or os.getenv('OLLAMA_URL', 'http://localhost:11434')
        # Use passed model_type or default, environment variable as last resort
        self.model = self.MODELS.get(
            model_type,
            os.getenv('OLLAMA_MODEL', self.MODELS['default'])
        )
        self.is_deepseek = 'deepseek' in self.model.lower()
        logger.info(f"Initialized Ollama client with model: {self.model} (DeepSeek: {self.is_deepseek})")
    
    def get_model_name(self) -> str:
        return self.model
    
    def update_api_key(self, api_key: str):
        # Ollama doesn't use API keys, but we need this method for the interface
        pass
        
    def set_model(self, model_type: str):
        """Set model based on type (default, fast, smart, code) or direct model name"""
        self.model = self.MODELS.get(model_type, model_type)
        self.is_deepseek = 'deepseek' in self.model.lower()
        
    def _clean_deepseek_output(self, text: str) -> str:
        """Remove thinking tags and content from DeepSeek output"""
        cleaned = re.sub(r'<think>.*?</think>', '', text, flags=re.DOTALL)
        cleaned = re.sub(r'<[^>]+>', '', cleaned)
        cleaned = re.sub(r'\s+', ' ', cleaned).strip()
        return cleaned
        
    async def generate_action_plan(self, query: str) -> dict:
        try:
            prompt = query + "\nReturn JSON and nothing else."
            
            async with aiohttp.ClientSession() as session:
                async with session.post(
                    f"{self.base_url}/api/generate",
                    json={
                        "model": self.model,
                        "prompt": prompt,
                        "stream": False,
                        "temperature": 0.7,
                        "system": "Convert input into numbered steps."
                    }
                ) as response:
                    if response.status != 200:
                        error_text = await response.text()
                        logger.error(f"Ollama API error: {error_text}")
                        return {
                            "status": "error",
                            "answer": f"Ollama API error: {error_text}",
                            "source": "ollama"
                        }
                    
                    result = await response.json()
                    response_text = result.get('response', '').strip()
                    
                    if self.is_deepseek:
                        response_text = self._clean_deepseek_output(response_text)
                        logger.debug(f"Cleaned DeepSeek response: {response_text}")
                    
                    return {
                        "status": "success",
                        "answer": response_text,
                        "source": "ollama"
                    }
                    
        except Exception as e:
            logger.error(f"Error generating action plan with Ollama: {e}", exc_info=True)
            return {
                "status": "error",
                "answer": f"Failed to generate action plan: {str(e)}",
                "source": "ollama"
            } 