import { AppError } from '../../utils/validators';

/**
 * The place-search provider failed, timed out, refused us or sent something
 * unexpected. Never retried in a loop: callers surface it and the client
 * tries again later.
 */
export class LocationSourceUnavailableError extends AppError {
  constructor(message = 'Location search is temporarily unavailable') {
    super(message, 503);
  }
}
