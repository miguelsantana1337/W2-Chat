export interface MetaWebhookBody {
  object?: string;
  entry?: MetaWebhookEntry[];
}

export interface MetaWebhookEntry {
  id?: string;
  time?: number;
  field?: string;
  value?: MetaCommentValue;
  changes?: Array<{
    field?: string;
    value?: MetaCommentValue;
  }>;
  messaging?: MetaMessagingEvent[];
}

export interface MetaCommentValue {
  id?: string;
  from?: {
    id?: string;
    username?: string;
  };
  text?: string;
  media?: {
    id?: string;
    media_product_type?: string;
  };
}

export interface MetaAttachment {
  type?: string;
  payload?: {
    url?: string;
    [key: string]: unknown;
  };
}

export interface MetaMessagingEvent {
  sender?: { id?: string };
  recipient?: { id?: string };
  timestamp?: number;
  message?: {
    mid?: string;
    text?: string;
    is_echo?: boolean;
    is_self?: boolean;
    is_deleted?: boolean;
    is_unsupported?: boolean;
    attachments?: MetaAttachment[];
  };
  postback?: {
    mid?: string;
    payload?: string;
    title?: string;
  };
  [key: string]: unknown;
}

export interface MetaSendResponse {
  recipient_id: string;
  message_id: string;
}
