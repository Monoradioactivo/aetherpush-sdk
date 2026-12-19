import React from 'react';

import {
    AppRegistry,
    Text
} from 'react-native';

const SECONDS_BEFORE_IMPORTING_SDK = 8;

const startedAt = Date.now();
while (Date.now() - startedAt < SECONDS_BEFORE_IMPORTING_SDK * 1000);

const CodePush = require("@aetherpush/react-native-code-push");

var request = new XMLHttpRequest();
request.onreadystatechange = function () {
    if (request.readyState === 4) {
        CodePush.notifyAppReady();
    }
};
request.open("POST", "CODE_PUSH_SERVER_URL/reportTestMessage", true);
request.setRequestHeader("Content-type", "application/json");
request.send(JSON.stringify({ message: "DEVICE_READY_AFTER_UPDATE" }));

const CODE_PUSH_TEST_APP_NAME = () => <Text>Update that needs seconds before it imports the SDK</Text>;

AppRegistry.registerComponent('CODE_PUSH_TEST_APP_NAME', () => CODE_PUSH_TEST_APP_NAME);
