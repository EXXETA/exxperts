/** What stands inside a room: its door's own colour, plain grey, or the app's lilac. */
export const ROOM_COLOURS = ["room", "grey", "lilac"] as const;
export type RoomColours = (typeof ROOM_COLOURS)[number];
