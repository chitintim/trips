// Made-up rows for the calendar feed tests: a trip to Tokyo from London, over the night British clocks go forward (28 March 2027).
import type { FeedData } from '../feed.ts'

export const ME = '00000000-0000-4000-8000-000000000001'
export const TRIP = '10000000-0000-4000-8000-000000000001'
const at = '2027-01-05T10:00:00+00:00'
const ev = (n: number, title: string, event_date: string, start_time: string | null, end_time: string | null, extra: Partial<FeedData['trips'][0]['events'][0]> = {}) => ({
  id: `20000000-0000-4000-8000-00000000000${n}`, title, event_date, start_time, end_time, all_day: false, category: 'activity', location: null, place_name: null, place_address: null, updated_at: at, metadata: {}, ...extra,
})
const bk = (n: number, title: string, booking_date: string, extra: Partial<FeedData['trips'][0]['bookings'][0]> = {}) => ({
  id: `30000000-0000-4000-8000-00000000000${n}`, title, vendor: null, notes: null, booking_date, end_date: null, status: 'reserved', timeline_event_id: null, place_name: null, place_address: null, updated_at: at, ...extra,
})

export const tokyo = (): FeedData => ({
  user_id: ME,
  scope: 'trip',
  trips: [{
    id: TRIP, name: 'Tokyo, spring; 東京', location: 'Tokyo', start_date: '2027-03-26', end_date: '2027-03-30', time_zone: 'Asia/Tokyo', updated_at: at,
    confirmation_enabled: true, confirmation_deadline: '2027-03-01T14:59:59+00:00', my_status: 'pending',
    events: [
      ev(1, 'Sam arrives', '2027-03-26', '15:30:00', null, { category: 'flight', metadata: { travel_details: true, direction: 'arrival', flight_ref: 'BA 5', airport_code: 'HND', set_off_date: '2027-03-25', set_off_time: '09:25' } }),
      ev(2, 'Izakaya night', '2027-03-27', '22:00:00', '01:30:00', { category: 'dining', location: 'Shinjuku, Tokyo\nsecond floor; ask for Jo jo@example.test' }),
      ev(3, 'Fish market', '2027-03-28', '11:00:00', '12:00:00', { place_name: 'Toyosu Market', place_address: '6 Chome Toyosu' }),
      ev(4, 'Pack and tidy', '2027-03-25', null, null),
      ev(5, 'Kit return', '2027-03-31', null, null, { all_day: true }),
      ev(6, 'Sam leaves', '2027-03-30', '22:50:00', null, { category: 'flight', metadata: { travel_details: true, direction: 'departure', flight_ref: 'BA 6', home_date: '2027-03-31', home_time: '05:10' } }),
      ev(7, 'A very long activity title that has to be folded because it is far past seventy-five octets, with é and 温泉 in it', '2027-03-29', '09:00:00', '09:00:00'),
    ],
    bookings: [
      bk(1, 'Hotel Gracery', '2027-03-26', { end_date: '2027-03-30', place_name: 'Hotel Gracery Shinjuku', notes: 'PRIVATE-NOTE paid £900' }),
      bk(2, 'Sushi table', '2027-03-28', { status: 'cancelled' }),
      bk(3, 'Fish market tickets', '2027-03-28', { timeline_event_id: '20000000-0000-4000-8000-000000000003' }),
    ],
    questions: [{ id: '40000000-0000-4000-8000-000000000001', title: 'Which day for Nikko?', vote_deadline: '2027-03-20T08:00:00+00:00', updated_at: at }],
    todos: [
      { id: '50000000-0000-4000-8000-000000000001', title: 'Buy a rail pass', due_date: '2027-03-10', deadline_kind: 'fixed', updated_at: at },
      { id: '50000000-0000-4000-8000-000000000002', title: 'Check passport', due_date: null, deadline_kind: 'before_trip', updated_at: at },
    ],
  }],
})
