/** Reading and writing one question's metadata, for "Add a to-do" after a decision (see `addTodo.ts`). */
import { supabase } from '../../../lib/supabase'
import type { Json } from '../../../types/database.types'

export async function readQuestionMetadata(sectionId: string): Promise<Json | null> {
  const { data, error } = await supabase.from('planning_sections').select('metadata').eq('id', sectionId).single()
  if (error) throw error
  return data.metadata
}

export async function writeQuestionMetadata(sectionId: string, metadata: Json): Promise<void> {
  const { data, error } = await supabase.from('planning_sections').update({ metadata }).eq('id', sectionId).select('id')
  if (error) throw error
  if (!data || data.length === 0) throw new Error("You don't have permission to change this question.")
}
