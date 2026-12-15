-- Acadamix AI: free model option (Google Gemini API free tier).
-- The AI service routes only to models whose provider key is set, in priority
-- order. Claude rows stay first, so if RADX later adds ANTHROPIC_API_KEY, Claude is
-- used automatically; with only GEMINI_API_KEY set, Gemini answers.
alter table public.ai_platform_models drop constraint if exists ai_platform_models_provider_check;
alter table public.ai_platform_models add constraint ai_platform_models_provider_check
  check (provider in ('anthropic','google','supabase'));

insert into public.ai_platform_models(purpose,provider,model_id,display_name,priority,input_cost_per_mtok,output_cost_per_mtok,notes) values
 ('chat','google','gemini-3.8-flash','Gemini 3.8 Flash (free tier)',30,0,0,'Free tier via a Google AI Studio key (GEMINI_API_KEY). Free-tier prompts may be used by Google to improve its products; low daily limits.'),
 ('chat','google','gemini-3.5-flash-lite','Gemini 3.5 Flash-Lite (free tier)',40,0,0,'Fallback when 3.8 Flash is rate-limited. Same free-tier terms.')
on conflict (purpose,provider,model_id) do nothing;
