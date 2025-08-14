import { useState, useCallback, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { apiClient } from '@/lib/api';
import { useToast } from '@/hooks/use-toast';

export interface Message {
  id: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  thinking?: string;
  created_at: string;
}

export interface Chat {
  id: string;
  title: string;
  created_at: string;
  updated_at: string;
}

export function useChat() {
  const [messages, setMessages] = useState<Message[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [currentChatId, setCurrentChatId] = useState<string | null>(null);
  const { toast } = useToast();
  const navigate = useNavigate();

  const loadChat = useCallback(async (chatId: string) => {
    try {
      console.log('🔄 Loading chat messages for:', chatId);
      
      // Always set the current chat ID first
      setCurrentChatId(chatId);
      
      // Don't reload if we're already viewing this chat and have messages
      if (currentChatId === chatId && messages.length > 0) {
        console.log('✅ Chat already loaded with messages, skipping reload');
        return;
      }

      const chatMessages = await apiClient.getMessages(chatId);
      console.log('📥 Received chat messages from API:', chatMessages?.length || 0);

      // Convert DB messages to our format
      const dbMessages = (chatMessages || []).map(msg => ({
        id: msg.id,
        role: msg.role as 'user' | 'assistant' | 'system',
        content: msg.content,
        thinking: msg.thinking,
        created_at: msg.createdAt
      })).filter(msg => msg.content && msg.content.trim()); // Filter out empty messages

      console.log('✅ Setting messages:', { count: dbMessages.length });
      
      // Only clear and set messages if we're not currently sending a message (to preserve temp messages)
      setMessages(prev => {
        // If we're currently loading (sending a message), keep temporary messages and only add new DB messages
        const tempMessages = prev.filter(msg => msg.id.startsWith('temp-'));
        if (tempMessages.length > 0) {
          console.log('🚀 Preserving temp messages during loadChat');
          const existingDbMessages = prev.filter(msg => !msg.id.startsWith('temp-'));
          const existingIds = new Set(existingDbMessages.map(msg => msg.id));
          const newDbMessages = dbMessages.filter(msg => !existingIds.has(msg.id));
          const allDbMessages = [...existingDbMessages, ...newDbMessages].sort(
            (a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime()
          );
          return [...allDbMessages, ...tempMessages];
        }
        
        // Otherwise, just set the DB messages
        return dbMessages.sort(
          (a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime()
        );
      });
    } catch (error) {
      console.error('❌ Error loading chat:', error);
      // Still set the current chat ID even if loading messages fails
      setCurrentChatId(chatId);
      // Only show error toast for genuine failures, not for new chats
      if (error instanceof Error && !error.message.includes('404')) {
        toast({
          title: "Error",
          description: "Failed to load chat messages",
          variant: "destructive",
        });
      }
    }
  }, [toast, currentChatId, messages.length]);

  // Set up real-time subscription for the current chat
  useEffect(() => {
    if (!currentChatId) return;

    console.log('Setting up real-time subscription for chat:', currentChatId);

    const pollInterval = setInterval(async () => {
      // Skip polling if we're in the middle of sending a message
      if (isLoading) {
        console.log('Skipping poll due to isLoading');
        return;
      }
      
      try {
        const messages = await apiClient.getMessages(currentChatId);
        setMessages(prev => {
          // Don't update if we have temporary messages (user is actively sending)
          const tempMessages = prev.filter(msg => msg.id.startsWith('temp-'));
          if (tempMessages.length > 0) {
            console.log('Skipping poll update due to temp messages');
            return prev;
          }
          
          // Convert DB messages to our format
          const dbMessages = messages.map(msg => ({
            id: msg.id,
            role: msg.role as 'user' | 'assistant' | 'system',
            content: msg.content,
            thinking: msg.thinking,
            created_at: msg.createdAt
          })).filter(msg => msg.content && msg.content.trim());

          const nonTempMessages = prev.filter(msg => !msg.id.startsWith('temp-'));
          
          // Check if we have new messages that aren't already displayed
          const existingMessageIds = new Set(nonTempMessages.map(msg => msg.id));
          const newMessages = dbMessages.filter(msg => !existingMessageIds.has(msg.id));
          
          // If we have new messages, update
          if (newMessages.length > 0) {
            const combined = [...nonTempMessages, ...newMessages].sort(
              (a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime()
            );
            return combined;
          }
          
          return prev;
        });
      } catch (error) {
        console.error('Error polling messages:', error);
      }
    }, 5000); // Increase poll interval to 5 seconds to be less aggressive

    return () => {
      clearInterval(pollInterval);
    };
  }, [currentChatId, isLoading]);

  const sendMessage = useCallback(async (content: string, chatId?: string, shouldNavigate: boolean = true) => {
    if (!content.trim()) return;

    console.log('🚀 sendMessage called:', {
      content: content.trim(),
      chatId,
      currentChatId,
      messagesLength: messages.length
    });

    // Check credits before sending message
    try {
      const profile = await apiClient.getProfile();
      if (!profile || profile.credits <= 0) {
        toast({
          title: "Insufficient Credits",
          description: "You need more credits to send messages. Please upgrade your plan.",
          variant: "destructive",
        });
        return;
      }
    } catch (error) {
      console.error('Error checking credits:', error);
      toast({
        title: "Error",
        description: "Failed to check credits. Please try again.",
        variant: "destructive",
      });
      return;
    }

    setIsLoading(true);
    let actualChatId = chatId || currentChatId;
    let isNewChat = false;
    
    // Create temporary user and assistant messages for immediate UX feedback
    const tempUserId = `temp-user-${Date.now()}`;
    const tempAssistantId = `temp-assistant-${Date.now()}`;

    const tempUserMessage: Message = {
      id: tempUserId,
      role: 'user',
      content: content.trim(),
      created_at: new Date().toISOString()
    };

    const tempAssistantMessage: Message = {
      id: tempAssistantId,
      role: 'assistant',
      content: 'Processing your request...',
      thinking: '',
      created_at: new Date().toISOString()
    };

    setMessages(prev => {
      const newMessages = [...prev, tempUserMessage, tempAssistantMessage];
      console.log('🚀 Adding temporary messages:', {
        previousCount: prev.length,
        newCount: newMessages.length,
        tempUser: tempUserMessage,
        tempAssistant: tempAssistantMessage
      });
      return newMessages;
    });
    
    // If this is a new chat, create it immediately
    if (!actualChatId) {
      isNewChat = true;
      try {
        // Create a new chat with a title based on the first message
        const chatTitle = content.trim().length > 50 
          ? content.trim().substring(0, 50) + '...' 
          : content.trim();

        const newChat = await apiClient.createChat(chatTitle);
        actualChatId = newChat.id;
        setCurrentChatId(actualChatId);
        
        console.log('✅ New chat created:', { chatId: actualChatId, title: chatTitle });
        
        // Don't navigate immediately for new chats - let the message sending complete first
        // Navigation will happen after the stream is done
      } catch (error) {
        console.error('Error creating chat:', error);
        toast({
          title: "Error",
          description: "Failed to create new chat",
          variant: "destructive",
        });
        // Remove temporary messages on error
        setMessages(prev => prev.filter(msg => !msg.id.startsWith('temp-')));
        setIsLoading(false);
        return;
      }
    }

    try {
      // Deduct credit first
      const creditResult = await apiClient.deductCredit();
      if (!creditResult.success) {
        throw new Error('Failed to deduct credit or insufficient credits');
      }

      // Send message to backend and get streaming response
      // Build message history excluding temporary messages, and include the current message
      const messageHistory = messages
        .filter(msg => !msg.id.startsWith('temp-') && msg.content && msg.content.trim())
        .map(msg => ({
          role: msg.role,
          content: msg.content
        }));
      
      // Add the current user message to the history
      const fullMessageHistory = [
        ...messageHistory,
        {
          role: 'user' as const,
          content: content.trim()
        }
      ];
      
      console.log('🚀 Sending message with history:', {
        chatId: actualChatId,
        content: content.trim(),
        historyLength: messageHistory.length,
        fullHistoryLength: fullMessageHistory.length,
        messageHistory: messageHistory,
        fullMessageHistory: fullMessageHistory
      });
      
      let stream;
      try {
        console.log('📤 Calling apiClient.sendMessage...');
        stream = await apiClient.sendMessage(actualChatId, content.trim(), fullMessageHistory);
        console.log('✅ Stream received:', stream);
      } catch (error) {
        console.error('❌ Error sending message:', error);
        // Update temporary assistant with error
        setMessages(prev => prev.map(msg => 
          msg.id === tempAssistantId 
            ? { 
                ...msg, 
                content: 'Sorry, I encountered an error while processing your request. Please try again.',
                thinking: ''
              }
            : msg
        ));
        toast({
          title: "Error",
          description: "Failed to send message. Please try again.",
          variant: "destructive",
        });
        throw error;
      }

      if (!stream) {
        throw new Error('No response stream received');
      }

      // Process the streaming response but keep the UI in "Processing" state until DB messages are available.
      const reader = stream.getReader();
      const decoder = new TextDecoder();

      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;

          const chunk = decoder.decode(value, { stream: true });
          const lines = chunk.split('\n');

          for (const line of lines) {
            if (line.startsWith('data: ')) {
              const data = line.slice(6);
              if (data === '[DONE]') {
                console.log('Stream ended');
                break;
              }
              // Intentionally ignore content updates here to keep UI in processing state
              // We'll fetch persisted messages right after the stream ends
            }
          }
        }
      } finally {
        reader.releaseLock();
      }

      // Invalidate cache and immediately fetch messages so we can replace temp messages
      apiClient.invalidateChatCache(actualChatId);
      
      // Wait a bit for the backend to save the messages
      await new Promise(resolve => setTimeout(resolve, 1000));
      
      try {
        const fresh = await apiClient.getMessages(actualChatId);
        const dbMessages = (fresh || []).map(msg => ({
          id: msg.id,
          role: msg.role as 'user' | 'assistant' | 'system',
          content: msg.content,
          thinking: msg.thinking,
          created_at: msg.createdAt
        })).filter(msg => msg.content && msg.content.trim());
        
        console.log('📥 Fetched fresh messages after stream:', dbMessages.length);
        
        setMessages(dbMessages.sort(
          (a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime()
        ));
        
        // Navigate to new chat after successful message sending (only if shouldNavigate is true)
        if (isNewChat && shouldNavigate) {
          console.log('🧭 Navigating to new chat after message sent:', actualChatId);
          navigate(`/chat/${actualChatId}`, { replace: true });
        }
      } catch (err) {
        console.error('Failed to refresh messages after stream end:', err);
        // If we can't fetch fresh messages, at least remove the processing state
        setMessages(prev => prev.map(msg => 
          msg.id === tempAssistantId 
            ? { ...msg, content: 'Response received. Please refresh to see the latest messages.' }
            : msg
        ));
        
        // Still navigate to new chat if this was a new chat (only if shouldNavigate is true)
        if (isNewChat && shouldNavigate) {
          console.log('🧭 Navigating to new chat after error:', actualChatId);
          navigate(`/chat/${actualChatId}`, { replace: true });
        }
      }

    } catch (error) {
      console.error('Error sending message:', error);
      // Update temporary assistant with error
      setMessages(prev => prev.map(msg => 
        msg.id === tempAssistantId 
          ? { ...msg, content: 'Sorry, I encountered an error while processing your request. Please try again.', thinking: '' }
          : msg
      ));
      toast({
        title: "Error", 
        description: "Failed to send message. Please try again.",
        variant: "destructive",
      });
      
      // Still navigate to new chat if this was a new chat (only if shouldNavigate is true)
      if (isNewChat && actualChatId && shouldNavigate) {
        console.log('🧭 Navigating to new chat after send error:', actualChatId);
        navigate(`/chat/${actualChatId}`, { replace: true });
      }
    } finally {
      setIsLoading(false);
    }
  }, [currentChatId, messages, toast, navigate]);

  const startNewChat = useCallback(() => {
    console.log('Starting new chat');
    setMessages([]);
    setCurrentChatId(null);
    setIsLoading(false);
  }, []);

  return {
    messages,
    isLoading,
    currentChatId,
    sendMessage,
    loadChat,
    startNewChat
  };
}
