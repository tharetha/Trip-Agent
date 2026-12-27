-- Migration 0031:
-- Add optional business TPIN (Tax Payer Identification Number) column on operators
-- for Admin Command Center verification during operator signup.

ALTER TABLE public.operators
  ADD COLUMN IF NOT EXISTS tpin text;
