import { matchQuestionResponseSchema } from '@krikbuzz/shared';
import { apiClient } from './apiClient';

export async function askMatchQuestion(matchId: string, question: string): Promise<string> {
  const response = await apiClient.post<unknown>(
    `/matches/${encodeURIComponent(matchId)}/ask`,
    { question },
  );
  const parsed = matchQuestionResponseSchema.parse(response.data);
  return parsed.answer;
}
