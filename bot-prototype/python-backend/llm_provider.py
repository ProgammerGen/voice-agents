# Development commit 0
# TODO: Replace browser_use functionality with lower-level OS system APIs
# from browser_use import Agent
from dotenv import load_dotenv
import importlib
import os
import logging
from langchain.load.dump import dumps
import json

logger = logging.getLogger(__name__)

class BrowserAgent:
    """Wrapper class for browser automation agent"""
    
    PROVIDER_MAPPINGS = {
        'anthropic': ('langchain_anthropic', 'ChatAnthropic', {'model_name': 'model', 'anthropic_api_key': 'api_key'}),
        'openai': ('langchain_openai', 'ChatOpenAI', {'model_name': 'model', 'openai_api_key': 'api_key'}),
        'groq': ('langchain_groq', 'ChatGroq', {'model_name': 'model', 'groq_api_key': 'api_key'}),
        'gemini': ('langchain_google_genai', 'ChatGoogleGenerativeAI', {'model': 'model', 'google_api_key': 'api_key'}),
        'ollama': ('langchain_ollama', 'ChatOllama', {'model': 'model'})
    }
    
    def __init__(self, task: str, context: str = ""):
        load_dotenv()
        self.task = task
        self.context = context
        
        # Get LLM config from env
        self.provider = os.getenv('LLM_PROVIDER', 'anthropic').lower()
        self.model = os.getenv('LLM_MODEL')
        self.api_key = os.getenv(f'{self.provider.upper()}_API_KEY')
        
        if self.provider not in self.PROVIDER_MAPPINGS:
            raise ValueError(f"Unsupported LLM provider: {self.provider}")
        if not self.model:
            raise ValueError("LLM_MODEL not specified in environment variables")
        if self.provider != 'ollama' and not self.api_key:  # Ollama doesn't need API key
            raise ValueError(f"API key for {self.provider} not found in environment variables")

    def _get_llm_class(self):
        """Dynamically import and return the appropriate LLM class"""
        try:
            module_name, class_name, param_mapping = self.PROVIDER_MAPPINGS[self.provider]
            module = importlib.import_module(module_name)
            return getattr(module, class_name), param_mapping
        except ImportError as e:
            raise ImportError(f"Failed to import {self.provider} provider. Please install the required package: {e}")
        except Exception as e:
            raise Exception(f"Error setting up {self.provider} provider: {e}")

    async def execute(self):
        """Execute the browser automation task"""
        try:
            # Get the appropriate LLM class and parameter mapping
            LLMClass, param_mapping = self._get_llm_class()
            
            # Build parameters dict based on mapping
            params = {}
            for llm_param, env_param in param_mapping.items():
                if env_param == 'model':
                    params[llm_param] = self.model
                elif env_param == 'api_key':
                    params[llm_param] = self.api_key
            
            logger.debug(f"Initializing {self.provider} with params: {params}")
            
            # Create LLM instance
            llm = LLMClass(**params)
            
            # TODO: Replace browser agent execution with lower-level OS system APIs
            # # Initialize agent with LLM
            # agent = Agent(
            #     task=f"{self.task} {self.context}".strip(),
            #     llm=llm
            # )
            
            # try:
            #     result = await agent.run()
            
            #     # Use LangChain's dumps to serialize the result
            #     serialized = json.loads(dumps(result))
            
            #     # Add additional metadata
            #     return {
            #         'status': 'success',
            #         'result': serialized,
            #         'gif_path': 'agent_history.gif' if os.path.exists('agent_history.gif') else None
            #     }
            
            # except Exception as agent_error:
            #     # Handle browser automation specific errors
            #     error_msg = str(agent_error)
            #     if 'message[' in error_msg and 'content must be a string' in error_msg:
            #         return {
            #             'status': 'error',
            #             'error': 'LLM API formatting error - please try again',
            #             'details': error_msg
            #         }
            #     else:
            #         return {
            #             'status': 'error',
            #             'error': 'Browser automation failed',
            #             'details': error_msg
            #         }
            return {'status': 'skipped', 'message': 'Browser agent execution is currently disabled.'}
            
        except Exception as e:
            logger.error(f"Error executing browser task: {e}")
            return {
                'status': 'error',
                'error': 'System error',
                'details': str(e)
            } 