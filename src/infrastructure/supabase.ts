import { createClient } from '@supabase/supabase-js'
import { publicSupabaseConfig } from './public-config'

export const config = publicSupabaseConfig(import.meta.env.VITE_SUPABASE_URL, import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY)
export const supabase = config ? createClient(config.url, config.key, {
  auth: { persistSession: false, autoRefreshToken: true, detectSessionInUrl: false },
}) : null
