// Phrases and passages for scripts/wake-eval.mjs: the wake phrase, phrases that sound like it, and ordinary
// talk (some of it full of near-misses like "tenacious", "ignore", "hey") for counting false wake-ups.
export const WAKE = ['Hey Ignacious!', 'Hey Ignacious.', 'Hey, Ignacious!', 'Hey Ignacious?', 'Hey, Ignacious.', 'Hey Ignacious…', 'Hey there, Ignacious!', 'Hey Ignacious!'];

// Sorted from "almost the same" to "only shares a word".
export const CONFUSABLE = [
  'Hey Ignatius!',
  'Hey Ignacio!',
  'Hey gracious!',
  'Hey genius!',
  'Hey, it’s delicious!',
  'Hey, I noticed.',
  'I can see us.',
  'Hey you!',
  'Hey there!',
  'Ignacious.',
  'Hey Siri.',
  'Okay Google.',
  'Pay attention.',
  'Hey, nice shoes!',
];

export const PASSAGES = [
  'So I finally tried that new bakery on the corner this morning. The line was out the door, but honestly it was worth it. They had these little cardamom buns that were still warm, and the lady at the counter gave me an extra one because she said I looked like I needed it. Which, fair. I did.',
  'Can you remind me what time the dentist appointment is on Thursday? I keep thinking it is at two, but there is a nagging voice in my head saying it might be at noon. If it is at noon I have to move my lunch with the team, and nobody is going to be happy about that.',
  'The weather has been so strange lately. Yesterday it was almost sixty degrees and sunny, and today there is frost on the windshield and the wind is howling. I wore the wrong coat twice this week. My hands were freezing on the walk to the car, and of course I could not find my gloves anywhere.',
  'I have been reading this book about the history of salt, of all things, and it is weirdly fascinating. Did you know that people used to be paid in salt? That is where the word salary comes from, apparently. I told my coworker about it and she looked at me like I had lost my mind.',
  'Hey, did you see the message from the landlord? They want to come by next week to check the smoke detectors and look at the heater. I said Tuesday afternoon works, but I am not sure anyone will be home. Maybe I can leave a key with the neighbor downstairs, she is always around.',
  'He was so tenacious about it, you would not believe. He kept calling the airline every single hour until someone finally agreed to refund the ticket. Honestly, I would have given up after the second call. It is kind of audacious, but it worked, so who am I to judge.',
  'Okay, so the recipe says two cups of flour, one teaspoon of baking soda, and a pinch of salt. Then you cream the butter and the sugar until it is light and fluffy, which takes longer than you think. The trick is to not overmix once the flour goes in, otherwise the cookies come out tough.',
  'I think we should repaint the living room this spring. Something warmer, maybe a soft terracotta or a deep green. The gray we have now makes everything look a little sad in the winter light. We would need to move the bookshelf, though, and that thing weighs a ton.',
  'My sister called last night and we talked for almost two hours. She is thinking about going back to school to study nursing, which I think is a great idea. She has always been the one who takes care of everybody. It would be nice for her to get paid for it for once.',
  'Ignore the noise in the background, the neighbors are doing some kind of renovation. It has been going on for three weeks now. First it was drilling, then hammering, and now it sounds like they are dragging furniture across the floor at seven in the morning. I am losing my patience a little.',
  'The garden is finally starting to come back to life. The tulips are poking through, and the rosemary somehow survived the winter, which feels like a small miracle. I want to plant tomatoes again this year, but last summer the squirrels ate every single one right before they were ripe.',
  'We should plan something for the long weekend. Maybe a little road trip up the river to that town with the antique shops and the pie place. Or we could just stay home, sleep in, and watch movies all day. Honestly both sound perfect right now. What do you think?',
  'The meeting went better than I expected. My manager actually liked the proposal, and she wants me to present it to the whole department next month. I am nervous about it, but in a good way. I just need to make the slides less boring and practice so I do not talk too fast.',
  'I cannot believe how spacious the new apartment is compared to the old one. There is a real closet in the bedroom, the kitchen has an actual counter, and the windows face east, so the morning light is gorgeous. The only downside is the stairs. Four floors with groceries is a workout.',
  'Did you hear the thunder last night? It woke me up around three and I could not fall back asleep. I ended up making tea and reading on the couch until the rain stopped. The cat was hiding under the bed the whole time, poor thing. She really hates storms.',
  'So the car is making this clicking sound whenever I turn left. The mechanic thinks it might be the joint on the axle, but he wants to look at it properly on Monday. I really hope it is not expensive. I was finally starting to save a little money again.',
  'Hey, can you grab some milk on your way home? And maybe eggs, if they have the brown ones. We are also out of coffee, which is basically an emergency in this house. Oh, and if you see those little clementines, get a bag of those too. Thank you, you are the best.',
  'I started going to a pottery class on Wednesday evenings. My first bowl came out completely lopsided, but the teacher said that gives it character. It is really relaxing, actually. Your hands are covered in clay, so you cannot look at your phone, and you just have to be present.',
  'The ignition on the old lawn mower finally gave out. I spent an hour pulling the cord before I realized it was not going to start. My dad says he can fix it, but he has been saying that about the garage door for two years. I might just buy a new one.',
  'What should we have for dinner tonight? I was thinking pasta, but we had pasta on Monday. Maybe tacos? We have the beans and the tortillas, I just need to pick up an avocado and some cilantro. Or we could order something and not do any dishes at all.',
  'I watched a documentary about octopuses last night and now I am obsessed. They can change color in a fraction of a second, they solve puzzles, and each arm can kind of think on its own. One of them escaped from its tank at an aquarium and walked across the floor to another tank.',
  'It is gracious of you to offer, but I really do not mind driving. I like the quiet on the highway, and I have a whole podcast series to catch up on. Besides, if you drive, you will want to stop at every single gas station for snacks, and we will never get there.',
  'The kids next door built the most amazing snow fort yesterday. It has two rooms and a little window, and they even made a flag out of an old pillowcase. They were out there until it got dark, and their mom had to come out three times to call them in for dinner.',
  'I need to call the bank about the charge I did not recognize. It is probably nothing, maybe a subscription I forgot about, but I want to be sure. Last year someone used my card number to buy concert tickets in another state, and it took weeks to sort out.',
  'You know what I miss? Writing letters. Real ones, on paper, with a stamp. My grandmother and I used to write to each other every month when I was in college. I still have all of her letters in a shoebox. Her handwriting was so beautiful, all loops and curls.',
  'This coffee is way too strong. I think I put in two scoops instead of one again. I am going to be bouncing off the walls until lunchtime. At least the kitchen smells amazing. Do you want a cup, or should I water it down a little first?',
  'Hey, look at that sunset! The whole sky is pink and orange, and the clouds look like they are on fire. Quick, get your phone, it will be gone in a minute. Every time I try to take a picture of it, it never looks as good as it does in real life.',
  'The library is having a book sale this weekend. Everything is a dollar, and hardcovers are two. Last time I came home with a stack of twelve books and I have only read three of them. I am going anyway, obviously. There is always room for one more shelf.',
];

// Short everyday lines read between takes of the phrase (they also count as things that must not wake him).
export const FILLERS = ['Good morning.', 'What time is it?', 'I made some tea.', 'Look at the snow!', 'Where are my keys?', 'That was so funny.', 'Turn the lights off.', 'See you tomorrow.'];
