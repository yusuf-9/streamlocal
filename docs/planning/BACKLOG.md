Client side issues -

- [x] The toaster styling is not correct. Is should be red for error toasts, orange for wraning toasts, green for success taosts and blue fo rinfo toasts.
- [x] The landign pages are a little too technical and have too long sentences for new users to understand. Make them intuitive, enganing, welcoming. Emphasie local video file streaming with 0 quality loss. The about page content is not written correctly. It is supposed to explain the motivation behind streamlocal, and the author's information, i.e. me.
- [x] The content on the terms and conditions, privacy policy are not professionally written. I dont know if we should be writing the stuff we currently have. Improve them and make them production ready.
- [x] Should the author's info at the bottom on the landing page. Something like, author @Yusuf, link to my github.
- [x] Remove the about link from the header on the ladnign pages. Add a github icon and link to github repo instead.
- [x] Errors obtained in the room join flow are not shown in red in the UI. Maybe we can show them as toasts?
- [x] Coming to the room UI, can you auto-hide the video controls when the cursor is not moving in the video element? Kind of similar to Youtube? And auto hide it on mmobile too? I may not have captured all the possible ways of showing the controls, but you get the point.
- [x] in the room UI, in the voice chat feature, sometimes it says the voice is connected for a remote user, but the user is not able to hear them. I think this might be because the user is still subscribing to the user's audio? The same goes for publishing, sometimes publishing takes time. Are we showing these states in the UI? Right now it just says voice connected/disconnected/reconnecting/unavailable? The per participant audio state can be also be subscribing (if it's a remote user), and if it is the same user, it coudl be publishing? Please improve the text shown in the UI.
- [x] On mobile phones (small screens, where the chat and participants UI sections are split into tabs), can you move the participants tab before the chat tab, and auto select it instead of the chat tab?
