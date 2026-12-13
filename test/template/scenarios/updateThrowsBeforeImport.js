import React from 'react';

import {
    AppRegistry,
    Text
} from 'react-native';

var request = new XMLHttpRequest();
request.onreadystatechange = function () {
    if (request.readyState === 4) {
        setTimeout(function () {
            throw new Error("This update throws before it imports the CodePush SDK.");
        }, 0);
    }
};
request.open("POST", "CODE_PUSH_SERVER_URL/reportTestMessage", true);
request.setRequestHeader("Content-type", "application/json");
request.send(JSON.stringify({ message: "DEVICE_READY_AFTER_UPDATE" }));

const CODE_PUSH_TEST_APP_NAME = () => <Text>Update that throws before importing the SDK</Text>;

AppRegistry.registerComponent('CODE_PUSH_TEST_APP_NAME', () => CODE_PUSH_TEST_APP_NAME);
